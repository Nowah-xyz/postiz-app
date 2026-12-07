const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
require('reflect-metadata');
function load(file, aliases = {}) {
  const mod = {exports:{}};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,experimentalDecorators:true,esModuleInterop:true}}).outputText, {
    module:mod,exports:mod.exports,URLSearchParams,FormData,process,console,
    require:n=>n.startsWith('@gitroom/')?aliases:require(n),
  });
  return mod.exports;
}
const {ThreadsProvider} = load('libraries/nestjs-libraries/src/integrations/social/threads.provider.ts', {
  SocialAbstract:class {assetBoolean(v){return v===true;}}, Rules:()=>x=>x, Plug:()=>()=>{},
  hasExtension:(p,e)=>p.endsWith('.'+e),
});
function setup(){
 const p=new ThreadsProvider(), calls=[];
 p.fetch=async(url,opt)=>{calls.push({params:opt?.body||new URL(url).searchParams});return {json:async()=>({id:'container-'+calls.length})};};
 p.checkLoaded=async()=>{};
 return {p,calls};
}
for(const [name,media] of [['text',[]],['image',[{path:'https://example.com/a.jpg'}]],['video',[{path:'https://example.com/a.mp4'}]],['carousel',[{path:'https://example.com/a.jpg'},{path:'https://example.com/b.jpg'}]]]) {
 test('scheduled '+name+' preserves topic through processing', async()=>{
  const {p,calls}=setup();
  const [result]=await p.postPending('user','token',[{id:'post',message:'Hello',media,settings:{topic_tag:' Travel Threads ',made_with_ai:true}}],{});
  if(name==='carousel'){
   assert.ok(calls.every(c=>!c.params.has('topic_tag')));
   await p.finalizePost('token',JSON.parse(JSON.stringify(result.pendingData)),{internalId:'user'});
  }
  assert.equal(calls.at(-1).params.get('topic_tag'),'Travel Threads');
  assert.equal(calls.at(-1).params.get('is_made_with_ai'),'true');
 });
 test('legacy '+name+' forwards topic',async()=>{
  const {p,calls}=setup();
  await p.createThreadContent('user','token',{message:'Hello',media,settings:{topic_tag:'Travel Threads'}});
  assert.equal(calls.at(-1).params.get('topic_tag'),'Travel Threads');
 });
}
test('omitted or blank topic keeps existing behavior',async()=>{
 for(const topic_tag of [undefined,'','   ']){
  const {p,calls}=setup();
  await p.postPending('user','token',[{message:'Hello',settings:{topic_tag}}],{});
  assert.equal(calls[0].params.has('topic_tag'),false);
 }
});
const {ThreadsDto}=load('libraries/nestjs-libraries/src/dtos/posts/providers-settings/threads.dto.ts');
const {validateSync}=require('class-validator');
test('topic schema rejects invalid input and permits omission',()=>{
 for(const tag of ['Travel Threads','',undefined,'A'.repeat(50)]) assert.equal(validateSync(Object.assign(new ThreadsDto(),{topic_tag:tag})).length,0);
 for(const tag of ['A'.repeat(51),'Travel.','Travel & Food',123,['Travel']]) assert.ok(validateSync(Object.assign(new ThreadsDto(),{topic_tag:tag})).length);
});
