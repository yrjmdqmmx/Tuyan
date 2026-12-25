import { createPrivateKey, createPublicKey, X509Certificate } from 'node:crypto';
import { siteConfig } from '../../../../packages/api/src/site.mjs';
import { requirePayment, returnUrl, notifyUrl } from './common.js';

export function directConfig(env, environment) {
  const { publicSiteOrigin } = siteConfig(env);
  const providers = {};
  const must = (value) => requirePayment(value, 'PLUS_INVALID_PAYMENT_CONFIG');
  const key = (base64, secret = false) => {
    const pem = Buffer.from(base64, 'base64').toString('utf8');
    must(pem.startsWith(secret ? '-----BEGIN PRIVATE KEY-----' : '-----BEGIN PUBLIC KEY-----'));
    const parsed = secret ? createPrivateKey(pem) : createPublicKey(pem);
    must(parsed.asymmetricKeyType === 'rsa' && parsed.asymmetricKeyDetails.modulusLength === 2048);
    return pem;
  };
  try {
    if (env.PLUS_ALIPAY_ENABLED === 'true') {
      const appId = env.PLUS_ALIPAY_APP_ID,
        sellerId = env.PLUS_ALIPAY_SELLER_ID;
      must(
        environment === 'live' &&
          /^\d{16}$/.test(appId) &&
          /^\d{16}$/.test(sellerId) &&
          env.PLUS_PAYMENT_RETURN_URL === returnUrl(publicSiteOrigin),
      );
      providers.alipay = {
        appId,
        sellerId,
        publicSiteOrigin,
        returnUrl: returnUrl(publicSiteOrigin),
        notifyUrl: notifyUrl('alipay', publicSiteOrigin),
        privateKey: key(env.PLUS_ALIPAY_PRIVATE_KEY_B64, true),
        publicKey: key(env.PLUS_ALIPAY_PUBLIC_KEY_B64),
      };
    }
    if (env.PLUS_WECHATPAY_ENABLED === 'true') {
      const mchid = env.PLUS_WECHATPAY_MCH_ID,
        appId = env.PLUS_WECHATPAY_APP_ID,
        serial = env.PLUS_WECHATPAY_SERIAL,
        apiV3Key = env.PLUS_WECHATPAY_API_V3_KEY;
      must(
        environment === 'live' &&
          /^\d{8,15}$/.test(mchid) &&
          /^wx[a-zA-Z0-9]{16}$/.test(appId) &&
          /^[A-F0-9]{16,64}$/.test(serial) &&
          /^[A-Za-z0-9]{32}$/.test(apiV3Key),
      );
      const certs = {},
        id = env.PLUS_WECHATPAY_PUBLIC_KEY_ID;
      if (id || env.PLUS_WECHATPAY_PUBLIC_KEY_B64) {
        must(/^PUB_KEY_ID_\d+$/.test(id));
        certs[id] = key(env.PLUS_WECHATPAY_PUBLIC_KEY_B64);
      }
      if (env.PLUS_WECHATPAY_PLATFORM_CERT_B64) {
        const cert = new X509Certificate(Buffer.from(env.PLUS_WECHATPAY_PLATFORM_CERT_B64, 'base64'));
        must(cert.validFromDate <= new Date() && new Date() < cert.validToDate);
        certs[cert.serialNumber] = cert.publicKey.export({ format: 'pem', type: 'spki' });
      }
      must(Object.keys(certs).length);
      providers.wechatpay = {
        mchid,
        appId,
        serial,
        apiV3Key,
        certs,
        privateKey: key(env.PLUS_WECHATPAY_PRIVATE_KEY_B64, true),
        publicSiteOrigin,
        notifyUrl: notifyUrl('wechatpay', publicSiteOrigin),
        jsapi: env.PLUS_WECHATPAY_JSAPI_ENABLED === 'true',
      };
    }
  } catch {
    throw Error('PLUS_INVALID_PAYMENT_CONFIG');
  }
  return providers;
}
