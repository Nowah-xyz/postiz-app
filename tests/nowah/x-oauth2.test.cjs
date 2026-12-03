const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');
const { TwitterApi: RealTwitterApi } = require('twitter-api-v2');
const path = require('node:path');
const source = path.resolve(__dirname, '../../libraries/nestjs-libraries/src/integrations/social/x.provider.ts');
let calls, result;
const user = { id: '42', username: 'nowah_test', name: 'Test', verified: false };
class TwitterApi extends RealTwitterApi {
  constructor(options) { super(options); calls.push(['client', options]); }
  async loginWithOAuth2(options) { calls.push(['login', options]); return result; }
  async refreshOAuth2Token(token) { calls.push(['refresh', token]); return result; }
  async generateAuthLink(url) { calls.push(['legacy', url]); return {url: 'https://x.com/oauth/authenticate', oauth_token:'legacy', oauth_token_secret:'secret'}; }
  async login(code) { calls.push(['legacyLogin', code]); return result; }
}
const aliases = {
  SocialAbstract: class { assetBoolean(value) { return value === true || value === "true"; } }, BadBody: Error, RefreshToken: Error,
  Rules: () => target => target, Plug: () => () => {}, PostPlug: () => () => {},
  stripHtmlValidation: (_, text) => text.replace(/<[^>]+>/g, ''),
  stripLinks: text => text, setHeartbeatDetails: () => {},
};
const mod = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true, esModuleInterop: true },
}).outputText, {
  module: mod, exports: mod.exports, process, Buffer, console,
  require: name => name === 'twitter-api-v2' ? { TwitterApi } : name.startsWith('@gitroom/') ? aliases : require(name),
}, { filename: source });
const { XProvider } = mod.exports;
beforeEach(() => {
  calls = [];
  process.env.X_CLIENT_ID = 'test-client';
  process.env.X_CLIENT_SECRET = 'test-secret';
  process.env.X_API_KEY = 'legacy-key';
  process.env.X_API_SECRET = 'legacy-secret';
  process.env.FRONTEND_URL = 'https://marketing.nowah.xyz';
  delete process.env.X_URL;
  result = { accessToken:'access', refreshToken:'refresh', expiresIn:7200, scope:['tweet.read','tweet.write','offline.access'], client:{v2:{me:async()=>({data:user})}} };
});
test('OAuth2 authorization uses random state and S256 PKCE, requests posting/media/offline scopes', async () => {
  const p = new XProvider();
  const a = await p.generateAuthUrl(), b = await p.generateAuthUrl();
  const u = new URL(a.url);
  assert.equal(u.searchParams.get('client_id'), 'test-client');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://marketing.nowah.xyz/integrations/social/x');
  assert.equal(u.searchParams.get('code_challenge_method').toUpperCase(), 'S256');
  assert.equal(u.searchParams.get('state'), a.state);
  assert.notEqual(a.state, b.state);
  assert.notEqual(a.codeVerifier, b.codeVerifier);
  assert.equal(u.searchParams.get('code_challenge'), crypto.createHash('sha256').update(a.codeVerifier.slice(7)).digest('base64url'));
  for (const scope of ['tweet.read','tweet.write','users.read','offline.access','media.write']) assert.ok(u.searchParams.get('scope').split(' ').includes(scope));
  assert.ok(!u.searchParams.get('scope').includes('dm.'));
  assert.ok(!a.url.includes('test-secret'));
});
test('OAuth2 callback exchanges the saved verifier and stores user token and refresh expiry', async () => {
  const r = await new XProvider().authenticate({code:'code',codeVerifier:'oauth2:verifier'});
  assert.equal(r.id, '42'); assert.equal(r.accessToken, 'oauth2:access');
  assert.equal(r.refreshToken,'refresh'); assert.equal(r.expiresIn,7200);
  assert.equal(calls.find(c=>c[0]==='login')[1].codeVerifier,'verifier');
});
test('missing offline grant fails instead of creating an account that expires silently', async () => {
  delete result.refreshToken;
  await assert.rejects(new XProvider().authenticate({code:'c',codeVerifier:'oauth2:v'}), /offline access/);
});
test('rotated refresh tokens persist without requiring a profile lookup', async () => {
  result.client = null; result.accessToken = 'renewed'; result.refreshToken='rotated';
  const r = await new XProvider().refreshToken('original');
  assert.equal(r.accessToken,'oauth2:renewed'); assert.equal(r.refreshToken,'rotated');
  assert.equal(r.expiresIn,7200);
  delete result.refreshToken;
  assert.equal((await new XProvider().refreshToken('original')).refreshToken,'original');
  await assert.rejects(new XProvider().refreshToken(''), /Reconnect/);
});
test('legacy apps and existing OAuth1 tokens keep their login and signing path', async () => {
  delete process.env.X_CLIENT_ID;
  const p = new XProvider();
  const a = await p.generateAuthUrl();
  assert.equal(a.codeVerifier,'legacy:secret');
  result.accessSecret='user-secret';
  assert.equal((await p.authenticate({code:'v',codeVerifier:a.codeVerifier})).accessToken,'access:user-secret');
  assert.match(p.authorizationHeader('POST','https://api.x.com/2/tweets','old:secret'), /^OAuth /);
});
test('SDK clients for media, analytics, mentions and plugs use user bearer tokens', async () => {
  const p = new XProvider();
  await p.getClient('oauth2:user-bearer');
  assert.equal(calls.at(-1)[1],'user-bearer');
  await p.getClient('old:secret');
  assert.equal(calls.at(-1)[1].accessToken,'old');
  assert.equal(calls.at(-1)[1].accessSecret,'secret');
});
test('scheduled publishing sends Bearer auth and retains media references', async () => {
  const p = new XProvider();
  p.fetch = async (url, options) => {
    assert.equal(url,'https://api.x.com/2/tweets');
    assert.equal(options.headers.Authorization,'Bearer access');
    const body = JSON.parse(options.body);
    assert.equal(body.text,'hello'); assert.deepEqual(body.media.media_ids,['media1']);
    return { json:async()=>({data:{id:'post1'}}) };
  };
  const r = await p.finalizePost('oauth2:access',{message:'hello',settings:{},mediaIds:['media1'],attempting:true,confirmed:true},{profile:'nowah_test'});
  assert.equal(r.postId,'post1');
});
test('thread replies also use Bearer authentication', async () => {
  const p = new XProvider(); p.uploadMedia=async()=>({reply:[]});
  p.fetch=async (url,options)=> {
    assert.equal(options.headers.Authorization,'Bearer access');
    assert.equal(JSON.parse(options.body).reply.in_reply_to_tweet_id,'previous');
    return {json:async()=>({data:{id:'reply1'}})};
  };
  const r=await p.comment('42','post','previous','oauth2:access',[{id:'reply',message:'reply text',settings:{},media:[]}],{profile:'nowah_test'});
  assert.equal(r[0].postId,'reply1');
});
test('callback parser accepts OAuth2 code/state and preserves OAuth1 callback fields', () => {
  const text=fs.readFileSync(path.resolve(__dirname,'../../apps/frontend/src/components/launches/continue.integration.tsx'),'utf8');
  const ast=ts.createSourceFile('callback.tsx',text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  let callback;
  const visit=node=>{
    if(ts.isVariableDeclaration(node) && node.name.getText(ast)==='modifiedParams') callback=node.initializer.arguments[0].getText(ast);
    ts.forEachChild(node,visit);
  };
  visit(ast);
  for(const searchParams of [{code:'code2',state:'state2'}, {oauth_token:'legacy',oauth_verifier:'verifier'}]) {
    const parsed=vm.runInNewContext('('+callback+')()', {provider:'x',searchParams});
    assert.equal(parsed.code,searchParams.code || searchParams.oauth_verifier);
    assert.equal(parsed.state,searchParams.state || searchParams.oauth_token);
  }
});
