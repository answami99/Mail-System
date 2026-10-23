import {first, now, run, stmt} from './common.js';

const monitoredWorkflows=['poll.yml','initial.yml','push.yml'];
export async function monitoringState(env) {
  return await first(env,'SELECT * FROM monitoring_control WHERE id=1') || {enabled:0,generation:0,restart_status:'none'};
}
export async function monitoringOn(env) { return (await monitoringState(env)).enabled===1; }

async function workflowRequest(env,file,action,body) {
  if(!env.GITHUB_DISPATCH_TOKEN || !monitoredWorkflows.includes(file) || !['enable','disable','dispatches'].includes(action)) return 0;
  try {
    const response=await fetch(`https://api.github.com/repos/answami99/Mail-System/actions/workflows/${file}/${action}`,{
      method:action==='dispatches'?'POST':'PUT',redirect:'manual',signal:AbortSignal.timeout(10000),
      headers:{Authorization:`Bearer ${env.GITHUB_DISPATCH_TOKEN}`,Accept:'application/vnd.github+json',
        'X-GitHub-Api-Version':'2026-03-10','Content-Type':'application/json','User-Agent':'RajasthanMailNotifier'},
      ...(body?{body:JSON.stringify(body)}:{})});
    return response.status;
  } catch { return 0; }
}
const workflowAccepted = status => status===200 || status===204;

export async function stopMonitoring(env) {
  const lease=crypto.randomUUID();
  // Stop locally first. A remote GitHub failure must never leave mailbox access enabled.
  await env.DB.batch([
    stmt(env,`UPDATE monitoring_control SET enabled=0,generation=generation+1,restart_status='none',
      action_lease=?,action_until=?,http_status=NULL WHERE id=1`,lease,now()+90),
    stmt(env,`UPDATE credentials SET lease=NULL,lease_until=0,
      last_finished=CASE WHEN last_result='running' THEN ? ELSE last_finished END,
      status=CASE WHEN last_result='running' THEN 'Monitoring stopped by host' ELSE status END,
      last_result=CASE WHEN last_result='running' THEN 'partial' ELSE last_result END`,now()),
    stmt(env,"UPDATE initial_checks SET lease=NULL WHERE state='pending'")
  ]);
  const statuses=await Promise.all(monitoredWorkflows.map(file=>workflowRequest(env,file,'disable')));
  await run(env,'UPDATE monitoring_control SET action_lease=NULL,action_until=0 WHERE action_lease=?',lease);
  return {stopped:true,workflows_disabled:statuses.every(workflowAccepted)};
}

export async function startMonitoring(env) {
  const lease=crypto.randomUUID(),time=now();
  const previous=await first(env,`UPDATE monitoring_control SET action_lease=?,action_until=?
    WHERE id=1 AND action_until<=? RETURNING *`,lease,time+90,time);
  if(!previous) return {busy:true};
  if(previous.enabled && previous.restart_status==='accepted') {
    await run(env,'UPDATE monitoring_control SET action_lease=NULL,action_until=0 WHERE action_lease=?',lease);
    return {already:true};
  }
  // These fixed workflows use the existing Actions-write token. No account data is dispatched.
  const statuses=await Promise.all(monitoredWorkflows.map(file=>workflowRequest(env,file,'enable')));
  if(!statuses.every(workflowAccepted)) {
    await run(env,`UPDATE monitoring_control SET restart_status='enable_failed',http_status=?,
      action_lease=NULL,action_until=0 WHERE action_lease=?`,statuses.find(s=>!workflowAccepted(s))||0,lease);
    return {failed:true};
  }
  const generation=previous.generation+(previous.enabled?0:1);
  await env.DB.batch([
    stmt(env,`UPDATE monitoring_control SET enabled=1,generation=?,restart_status='dispatching',requested_at=?,http_status=NULL
      WHERE id=1 AND action_lease=?`,generation,time,lease),
    // A mailbox stopped after authentication errors gets one controlled recovery attempt.
    // Another auth/protocol failure re-pauses it immediately; personal delivery pauses stay set.
    stmt(env,`UPDATE credentials SET paused=0,failures=CASE WHEN paused=1 THEN 2 ELSE failures END,last_slot=NULL
      WHERE ?=0 AND EXISTS(SELECT 1 FROM monitoring_control WHERE id=1 AND enabled=1 AND action_lease=?)
      AND EXISTS(SELECT 1 FROM access_keys k WHERE k.id=credentials.key_id AND k.active=1)
      AND EXISTS(SELECT 1 FROM members m WHERE m.key_id=credentials.key_id AND m.active=1 AND m.blocked=0)`,previous.enabled,lease)
  ]);
  const current=await monitoringState(env);
  if(!current.enabled || current.action_lease!==lease) return {stopped:true};
  const status=await workflowRequest(env,'poll.yml','dispatches',{
    ref:'main',inputs:{force:true,monitoring_generation:String(generation)}});
  const accepted=workflowAccepted(status);
  const recorded=await first(env,`UPDATE monitoring_control SET restart_status=?,http_status=?,action_lease=NULL,action_until=0
    WHERE id=1 AND enabled=1 AND generation=? AND action_lease=? RETURNING id`,accepted?'accepted':'failed',status,generation,lease);
  return recorded?{accepted,failed:!accepted}:{stopped:true};
}
