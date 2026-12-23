import {test} from 'node:test';
import assert from 'node:assert/strict';
import {latestRelease,version} from '../maintenance.mjs';

function published(tag) {
  return {draft:false,prerelease:false,tag_name:'v'+tag,
    assets:[{name:'SuiXing-Codex-'+tag+'-win-x64.msi',size:1200,state:'uploaded'}]};
}
function check(value){
  return latestRelease(async (url,options)=>{
    assert.equal(url,'https://api.github.com/repos/cuipengdba/SuiXing-Codex/releases/latest');
    assert(!options.body&&!options.headers.Authorization);
    assert.equal(options.redirect,'error');
    return {ok:true,json:async()=>value};
  });
}
test('本机手动升级检查只接受附有正式安装包的数字版本',async()=>{
  assert.deepEqual(await check(published(version)),{latest:version,newer:false,match:true});
  assert.equal((await check(published('4.1.0'))).newer,false);
  assert.equal((await check(published('5.0.0'))).newer,true);
  for (const diff of [{draft:true},{prerelease:true},{tag_name:'v5.0.0-beta'},{tag_name:'v5.0.0/other'},{assets:[]}]){
    await assert.rejects(check({...published('5.0.0'),...diff}),e=>e.httpStatus===503);
  }
  await assert.rejects(latestRelease(async()=>{throw Error('offline')}),e=>e.httpStatus===503);
});
