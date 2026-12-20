import test from 'ava';
import {languages,uiLanguage,normalizeLanguage,phrase,errorHint,toolLabel} from '../src/localization.js';
import {TOOL_ERROR_CODES} from '../src/tool-errors.js';
import {recommend} from '../src/tools/catalog.js';
import {parseConfig} from '../src/config.js';
import {ToolFactory} from '../src/tool-factory.js';

test('language is separate from the game locale and resolves deterministically',t=>{
  const saved=process.argv;
  try{
    process.argv=['node','test','--language','ja_jp','--locale','zh_cn'];
    const cfg=parseConfig();
    t.is(cfg.language,'ja-JP');t.is(cfg.locale,'zh_cn');
    t.is(uiLanguage(cfg,{LC_ALL:'ko_KR.UTF-8'}),'ja-JP');
    t.is(uiLanguage({locale:'zh_mo'}),'zh-TW');
    t.is(uiLanguage({language:'auto',locale:'zh_cn'},{LANG:'ja_JP',LC_MESSAGES:'en_GB',LC_ALL:'ko_KR.UTF-8'}),'ko-KR');
    t.is(uiLanguage(undefined,{LANG:'C'}),'en-US');
    t.is(normalizeLanguage('zh-Hant-HK'),'zh-TW');
    t.is(normalizeLanguage('constructor'),undefined);
  }finally{process.argv=saved;}
});
for(const [i,lang] of languages.entries())test('local resources '+lang,t=>{
  const query=['tower','塔','塔樓','タワー','망루','Turm','Tour','Torre','Башня','Torre'][i];
  const res=recommend(query,undefined,4,lang);
  t.is(res.kind,'tower');t.true(res.choices.length>=3);t.is(res.next,phrase(lang,'choose'));
  t.truthy(toolLabel(lang,'check-version'));
  for(const code of TOOL_ERROR_CODES)t.true(errorHint(lang,code).length>2);
  const factory=new ToolFactory({} as never,{getConfig:()=>({language:lang})} as never);
  const receipt={status:'error',code:'invalid_arguments'};
  const response=factory.createErrorResponse('XYZ',receipt);
  t.deepEqual(response.structuredContent,receipt);
  t.true(response.content[0].text.includes('XYZ'));
  if(lang!=='en-US')t.true(response.content[0].text.startsWith(phrase(lang,'invalid_arguments')));
});
test('per-instance translations preserve selectable geometry and links',t=>{
  const data=languages.map(lang=>recommend('castle',undefined,4,lang));
  t.is(new Set(data.map(d=>d.next)).size,languages.length);
  const identity=(r:typeof data[number])=>r.choices.map(c=>'choice' in c?c.choice:c.url);
  for(const r of data)t.deepEqual(identity(r),identity(data[0]));
});
