import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {inspectFile,summarize,officeSample} from '../preview.mjs';
function archive(name,text,size){
  const path=Buffer.from(name),data=Buffer.from(text),compressed=deflateRawSync(data);
  const local=Buffer.alloc(30),central=Buffer.alloc(46),tail=Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(path.length,26);
  central.writeUInt32LE(0x02014b50);central.writeUInt16LE(8,10);central.writeUInt32LE(compressed.length,20);
  central.writeUInt32LE(size??data.length,24);central.writeUInt16LE(path.length,28);
  tail.writeUInt32LE(0x06054b50);tail.writeUInt16LE(1,10);tail.writeUInt32LE(30+path.length+compressed.length,16);
  return Buffer.concat([local,path,compressed,central,path,tail]);
}
test('Office extraction is limited to approved in-memory parts and bounded expansion',()=>{
  const xml='<w:t>一 &amp; 二</w:t><a:t>abc</a:t>';
  for(const name of ['word/document.xml','ppt/slides/slide1.xml','xl/sharedStrings.xml']){
    assert.equal(officeSample(archive(name,xml)),'一 & 二 abc');
  }
  assert.equal(officeSample(archive('../../word/document.xml',xml)),'');
  assert.equal(officeSample(archive('word/document.xml',xml,4000000)),'');
  assert.equal(officeSample(archive('word/document.xml',xml,2)),'');
  assert.equal(officeSample(Buffer.from('broken')),'');
});
test('bounded plain text, PDF metadata and photo detection never generate active embeds',()=>{
  assert.equal(summarize('test.html',Buffer.from('a'.repeat(7000))).text.length,6000);
  assert.equal(summarize('test.heic',Buffer.alloc(0)).kind,'photo');
  assert.equal(summarize('large.pdf',null).kind,'file');
  assert.match(summarize('test.pdf',Buffer.from('%PDF-1.4 /Count 2 /Title (Example)')).text,/Example/);
});
test('revocation during summary blocks the digest',async()=>{
  let allowed=true;
  await assert.rejects(inspectFile({size:2,name:'a.txt',async *open(){yield Buffer.from('a');allowed=false;yield Buffer.from('b')}},()=>allowed),{httpStatus:403});
});
