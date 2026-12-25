import {directConfig} from './payments/config.js';
import {parseUserIds} from './config-lists.js';
import {normalizeBailianWorkspace} from './bailian-workspace.js';
import {readFileSync} from 'node:fs';
import {enabledPlusModels,isPlusModelEnabled,validatePlusPricing} from './plus-pricing.js';
import {assertAdminPilotConfig} from './plus-admin-pilot.js';
import {CN_PLANS,CN_PRICING_VERSION,DOMESTIC_PLUS_MODEL_KEYS,PLUS_MODEL_POOL,PLUS_PRODUCT,SUBSCRIPTION_PLANS,plusTaskSpec} from '../../../packages/api/src/plus.mjs';
import {createCreemModerator} from './creem-moderation.js';
import {creemCreditsConfig} from './creem-credits.js';
export function loadPlusConfig(env={}) {
  const siteEdition=env.SITE_EDITION?.trim() || 'cn';
  const domestic=siteEdition==='cn';
  const enabled=env.PLUS_ENABLED==='true';
  // Never forward domestic user text to a third-party overseas moderator.
  const moderatePrompt=createCreemModerator(env);
  const creem=creemCreditsConfig(env);
  // Only the explicit Global Creem gate may open public checkout.
  if (enabled && env.SITE_EDITION?.trim() === 'global' && (
    (!creem && (env.PLUS_ADMIN_ONLY === 'false' || env.PLUS_NEW_PURCHASES_ENABLED === 'true')) ||
    env.PLUS_ALIPAY_ENABLED === 'true' || env.PLUS_WECHATPAY_ENABLED === 'true'
  )) throw Error('PLUS_GLOBAL_ADMIN_PILOT_ONLY');
  const environment=env.PLUS_PAYMENT_ENVIRONMENT||'sandbox';
  const executionMode=env.PLUS_EXECUTION_MODE||'disabled';
  const production=env.NODE_ENV==='production',adminOnly=env.PLUS_ADMIN_ONLY!=='false';
  const adminPilotPlan=String(env.PLUS_ADMIN_PILOT_PLAN || '').trim();
  // The pilot adapter grants a monthly entitlement on access. Keep it admin-only.
  const plusBetaUserIds=domestic&&!adminPilotPlan
    ? parseUserIds(env.PLUS_BETA_USER_IDS,'PLUS_BETA_USER_IDS') : new Set();
  const newPurchasesEnabled=env.PLUS_NEW_PURCHASES_ENABLED==='true',newTasksEnabled=env.PLUS_NEW_TASKS_ENABLED==='true';
  if(creem?.checkoutEnabled&&!newTasksEnabled)throw Error('PLUS_LIVE_NOT_READY');
  if(adminPilotPlan)assertAdminPilotConfig({enabled,adminOnly,newPurchasesEnabled,adminPilotPlan});
  if(!['sandbox','live'].includes(environment))throw Error('PLUS_INVALID_ENVIRONMENT');
  const direct=enabled?directConfig(env,environment):{};
  const enabledProviders=Object.keys(direct);
  if(adminPilotPlan&&enabledProviders.length)throw Error('PLUS_ADMIN_PILOT_FORBIDS_PURCHASES');
  if(enabled&&environment==='live'&&!adminOnly&&(!enabledProviders.length&&!creem||env.PLUS_LIVE_COMMERCE_READY!=='true'))throw Error('PLUS_ADMIN_ONLY_REQUIRED');
  if(enabled&&production&&environment!=='live')throw Error('PLUS_PRODUCTION_REQUIRES_LIVE');
  if(!['disabled','simulation','managed'].includes(executionMode))throw Error('PLUS_PAID_EXECUTION_NOT_VALIDATED');
  if(enabled&&(production||environment==='live')&&executionMode==='simulation')throw Error('PLUS_SIMULATION_LOCAL_ONLY');
  const modelExecutionEnabled=enabled&&executionMode==='managed'&&env.PLUS_MODEL_EXECUTION_ENABLED==='true';
  const pricingFile=env.PLUS_PRICING_FILE || (domestic ? new URL('../billing/'+CN_PRICING_VERSION+'.json',import.meta.url) : '');
  const pricing=modelExecutionEnabled?validatePlusPricing(JSON.parse(readFileSync(pricingFile, 'utf8'))):undefined;
  // Never silently replace a configured tariff. Require an edition-matched
  // snapshot before enabling new managed work.
  if (pricing && (domestic !== (pricing.version===CN_PRICING_VERSION) ||
      domestic && (enabledPlusModels(pricing).length!==DOMESTIC_PLUS_MODEL_KEYS.length ||
      !DOMESTIC_PLUS_MODEL_KEYS.every(key=>isPlusModelEnabled(pricing,key))))) throw Error('PLUS_PRICING_EDITION_MISMATCH');
  if(pricing&&pricing.creditCostMicros!==PLUS_PRODUCT.creditCostMicros)throw Error('PLUS_CREDIT_CONVERSION_MISMATCH');
  const bailianApiKey=modelExecutionEnabled?String(env.PLUS_BAILIAN_API_KEY||''):'';
  const workspaceId=String(env.PLUS_BAILIAN_WORKSPACE_ID||'').trim();
  const bailianWorkspace=workspaceId?normalizeBailianWorkspace({
    workspaceId,region:String(env.PLUS_BAILIAN_REGION||'').trim()||'cn-beijing',
  }):undefined;
  if(domestic && bailianWorkspace && bailianWorkspace.region!=='cn-beijing')throw Error('PLUS_DOMESTIC_REGION_REQUIRED');
  const providerApiKeys={
    bailian:bailianApiKey,
    ark:modelExecutionEnabled ? String(env.PLUS_ARK_API_KEY || '') : '',
    zenmux:!domestic && modelExecutionEnabled ? String(env.PLUS_ZENMUX_API_KEY || '') : '',
    runware:!domestic && modelExecutionEnabled ? String(env.PLUS_RUNWARE_API_KEY || '') : '',
  };
  if(modelExecutionEnabled){
    const models=enabledPlusModels(pricing);
    const hasKey=key=>Boolean(providerApiKeys[key.split(':')[0]]?.trim());
    const configured=adminPilotPlan
      ? [PLUS_MODEL_POOL.text,PLUS_MODEL_POOL.image].every(pool=>models.some(key=>Object.hasOwn(pool,key)&&hasKey(key)))
      : models.every(hasKey);
    if(!configured)throw Error('PLUS_MODEL_NOT_CONFIGURED');
    if(enabledProviders.length&&newPurchasesEnabled){
      if(!newTasksEnabled)throw Error('PLUS_LIVE_NOT_READY');
      for(const plan of Object.values(domestic?CN_PLANS:SUBSCRIPTION_PLANS).filter(plan=>plan.sellable)){
        for(const mode of Object.keys(plan.presets)){
          const {mainModel,imageModel}=plusTaskSpec({tier:plan.tier,mode},pricing.version);
          if(!isPlusModelEnabled(pricing,mainModel)||!isPlusModelEnabled(pricing,imageModel))throw Error('PLUS_MODEL_NOT_CONFIGURED');
        }
      }
    }
  }
  // Live resources never fall back to sandbox credentials or entitlements.
  const resourcePrefix=environment==='live'?'PLUS_WATCHA_LIVE_':'PLUS_WATCHA_SANDBOX_';
  const apiKey=enabled?String(env[resourcePrefix+'API_KEY']||''):'';
  const entitlementId=enabled?String(env[resourcePrefix+'ENTITLEMENT_ID']||''):'';
  const returnUrl=String(env.PLUS_PAYMENT_RETURN_URL||'');
  if(enabled&&returnUrl){const u=new URL(returnUrl);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash||(environment==='live'&&u.protocol!=='https:'))throw Error('PLUS_INVALID_RETURN_URL');}
  const paymentConfigured=creem ? creem.checkoutEnabled : Boolean(enabledProviders.length||apiKey&&entitlementId&&returnUrl);
  if(enabled&&environment==='live'&&(newPurchasesEnabled||newTasksEnabled)){
    const pilotTasks=Boolean(adminPilotPlan)&&adminOnly&&!newPurchasesEnabled;
    const commerceReady=(paymentConfigured||creem&&!newPurchasesEnabled)&&env.PLUS_LIVE_COMMERCE_READY==='true';
    if(!modelExecutionEnabled||!(pilotTasks||commerceReady))throw Error('PLUS_LIVE_NOT_READY');
  }
  return {siteEdition,direct,enabledProviders,backgroundReconciliationEnabled:env.PLUS_BACKGROUND_RECONCILIATION_ENABLED==='true',enabled,adminOnly,adminPilotPlan,plusBetaUserIds,environment,executionMode,modelExecutionEnabled,pricing,bailianApiKey,providerApiKeys,apiKey,entitlementId,returnUrl,newPurchasesEnabled,newTasksEnabled,
    applicationId:String(env.PLUS_WATCHA_APPLICATION_ID||''),skuId:String(env[resourcePrefix+'SKU_ID']||''),
    ...(bailianWorkspace?{bailianWorkspace}:{}),...(moderatePrompt?{moderatePrompt}:{}),...(creem?{creem}:{}),paymentConfigured};
}
