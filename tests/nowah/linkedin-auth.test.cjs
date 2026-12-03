const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
const source = path.resolve(__dirname, '../../libraries/nestjs-libraries/src/integrations/social/linkedin.provider.ts');
function provider(fetch) {
  const mod = { exports: {} };
  const aliases = {
    SocialAbstract: class { checkScopes(required, got) { assert.deepEqual([...required], got.split(' ')); } },
    Rules: () => target => target, PostPlug: () => () => {}, Tool: () => () => {}, DashboardFunction: () => () => {},
    makeSecureId: () => require('node:crypto').randomBytes(16).toString('hex'),
  };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true, esModuleInterop: true },
  }).outputText, {
    module: mod, exports: mod.exports, URLSearchParams, Buffer, fetch,
    process: {env: {LINKEDIN_CLIENT_ID:'personal-client', LINKEDIN_CLIENT_SECRET:'test-secret', FRONTEND_URL:'https://marketing.nowah.xyz'}},
    require: name => name.startsWith('@gitroom/') ? aliases : name === 'sharp' || name === 'image-to-pdf' ? () => {} : require(name),
  });
  return new mod.exports.LinkedinProvider();
}
test('personal authorization needs only self-service scopes and allows consent', async () => {
  const p = provider();
  const a = await p.generateAuthUrl();
  const u = new URL(a.url);
  assert.equal(u.searchParams.get('scope'), 'openid profile w_member_social');
  assert.equal(u.searchParams.get('client_id'), 'personal-client');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://marketing.nowah.xyz/integrations/social/linkedin');
  assert.equal(u.searchParams.get('state'), a.state);
  assert.equal(u.searchParams.has('prompt'), false);
});
test('personal callback succeeds without restricted v2/me permission', async () => {
  const calls = [];
  const p = provider(async (url, options) => {
    calls.push(url);
    if (url.endsWith('/accessToken')) {
      assert.equal(options.body.get('client_secret'), 'test-secret');
      return {json: async () => ({access_token:'token', expires_in:5184000, scope:'openid profile w_member_social'})};
    }
    assert.equal(url, 'https://api.linkedin.com/v2/userinfo');
    return {json: async () => ({sub:'member-id',name:'Test Member',picture:'https://example.com/photo.png'})};
  });
  const r = await p.authenticate({code:'code',codeVerifier:'state'});
  assert.equal(r.id, 'member-id');
  assert.equal(r.username, 'member-id');
  assert.equal(r.accessToken, 'token');
  assert.equal(calls.length, 2);
});
