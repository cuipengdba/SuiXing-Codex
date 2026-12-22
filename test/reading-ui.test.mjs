import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

const nodes = node => node?.tag ? [node,...node.children.flatMap(nodes)] : [];
const content = node => typeof node === 'string' ? node : node.textContent ?? node.children.map(content).join('');
async function render(text,writeText) {
  const p = mockPage({search:'?thread=a'});
  if (writeText) p.browser.navigator.clipboard = {writeText};
  p.thread.messages = [{role:'assistant',text}];
  await settle();
  const article = p.ui.messages.children[0];
  const all = nodes(article);
  return {...p,article,all,find:tag=>all.find(n=>n.tag===tag)};
}
test('回答使用结构化标题、列表、粗体和行内代码，保留原消息',async()=>{
  const source = '## 事项\n\n- 运行 \x60npm test\x60\n- **核对**\n3. 做完\n\n第二段\n下一行';
  const {article,find,all} = await render(source);
  assert.equal(article.sourceText,source);
  assert.equal(find('strong').getAttribute('aria-level'),'2');
  assert.equal(find('ul').children.length,2);
  assert.equal(find('ol').start,3);
  assert.equal(find('code').textContent,'npm test');
  assert(all.some(n=>n.tag==='strong' && n.textContent==='核对'));
  assert.equal(content(find('p')),'第二段\n下一行');
});
test('复制代码与复制全文分开，保留内部换行、缩进和嵌套短围栏',async()=>{
  const copies = [];
  const body = '    <script>\r\n\x60\x60\x60\r\n\t const x = 2;';
  const source = '示例\r\n~~~~html\r\n'+body+'\r\n~~~~\r\n结束';
  const {article,find,all} = await render(source,value=>copies.push(value));
  assert.equal(find('pre').textContent,body);
  assert(all.some(n=>n.tag==='span' && n.textContent==='html'));
  const wrap = all.find(n=>n.textContent==='换行');
  wrap.onclick(); assert.equal(find('pre').className,'wrapCode');
  wrap.onclick(); assert.equal(wrap.getAttribute('aria-pressed'),'false');
  await all.find(n=>n.className==='copyCode').onclick();
  await article.children.find(n=>n.className==='copy').onclick();
  assert.deepEqual(copies,[body,source]);
});
test('HTML、链接与语言标记均不解释为 DOM，未结束的代码块可读',async()=>{
  const source = '# <img src=x>\n[跳转](javascript:alert())\n\x60\x60\x60<a>\n<script>x</script>';
  const {find,all} = await render(source);
  for (const tag of ['a','img','script']) assert(!find(tag));
  assert.equal(find('pre').textContent,'<script>x</script>');
  assert.equal(content(find('p')),'[跳转](javascript:alert())');
  assert.equal(content(find('strong')),'<img src=x>');
  assert(!all.some(n=>n.className==='copyCode'));
  assert(all.some(n=>n.tag==='span' && n.textContent==='代码'));
});
test('超长、超密标记按原文完整展示，复制失败提示可手选',async()=>{
  for (const text of ['x'.repeat(140000),'- x\n'.repeat(1900),'\x60a\x60'.repeat(3000)]) {
    const {article} = await render(text);
    assert.equal(article.children[1].textContent,text);
    assert.equal(article.children[1].childElementCount,0);
  }
  const {ui,all} = await render('~~~ts\nlet ok;\n~~~',async()=>{throw Error('Denied')});
  await all.find(n=>n.className==='copyCode').onclick();
  assert.match(ui.toast.textContent,/长按代码/);
});
