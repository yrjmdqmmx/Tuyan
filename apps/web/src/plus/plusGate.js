// Live catalog gates shared by the task shell and the Plus page. Imports
// nothing, so the task shell never pulls in the catalog or its model pool.

/** Managed tasks may be quoted: simulation, or managed execution with paid models enabled. */
export const managedTasksOpen=catalog=>catalog?.enabled===true&&catalog.newTasksEnabled===true
  &&(catalog.executionMode==='simulation'||catalog.executionMode==='managed'&&catalog.paidExecutionEnabled===true);

// A CN staff grant may be pending its first membership check this month.
// Never infer this role from a missing checkout, a local role, or balance.
export const hasAdminTier=(catalog,globalSite)=>globalSite===false &&
  catalog?.capabilities?.canInspectAdmin===true && catalog.tier==='ultra';

/** Admin pilot: tasks open without checkout; the gateway grants the calendar month on a membership check. */
export const adminPilot=catalog=>catalog?.adminPilot??(managedTasksOpen(catalog)&&catalog.paymentConfigured!==true&&catalog.newPurchasesEnabled!==true);
