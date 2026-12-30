/** 临时浏览器使用两种编码的同一份中文样书，验证本机导入、校对和去重。 */
import assert from 'node:assert/strict';

async function inspectChapters(page, capture, count, duplicate) {
  const button = name => page.getByRole('button', {name,exact:true}).first();
  const row = page.getByTestId('import-preview-chapter');
  const query = page.getByLabel('搜索预览目录');
  const filter = page.getByRole('checkbox', {name:'只看含重复内容的章节'});
  const text = page.getByTestId('import-section-text');
  await button('核对目录与正文').click();
  await query.waitFor();
  await row.first().waitFor();
  assert.equal(await row.count(),8);
  if (duplicate) {
    await filter.click();
    assert.equal(await filter.getAttribute('aria-checked'),'true');
  } else {
    assert.equal(await filter.count(), 0);
    await button('下页').click();
    assert.match(await row.first().innerText(),/第9章/);
    await button('上页').click();
    await button('末页').click();
    assert.match(await row.last().innerText(),/归航/);
    await button('首页').click();
    await query.fill('不存在的章节');
    await page.getByText(/没有找到章节/).waitFor();
    await button('清空').click();
    await query.fill(String(count).replace(/[0-9]/g, n => String.fromCharCode(n.charCodeAt(0)+0xfee0)));
    assert.equal(await row.count(),1);
    assert.match(await row.first().innerText(),/归航/);
  }
  await query.fill('归航');
  await row.first().getByText('查看',{exact:true}).click();
  assert.match(await text.textContent(),new RegExp('第' + count + '封信到了'));
  assert.match(await row.first().innerText(), duplicate ? /书架中已有.*将跳过/ : /将保留/);
  await button('展开本节').click();
  assert.match(await text.textContent(),/会有新信吗？$/);
  await button('收起本节').click();
  await capture(duplicate ? 'letters-checked-duplicate' : 'letters-checked-tail');
  await button('返回预览').click();
  await query.waitFor({state:'hidden'});
}

async function verifyLargeBook({page, width, capture, origin}, count) {
  assert(Number.isInteger(count) && count > 12 && count <= 30000);
  page.setDefaultTimeout(60000);
  const repeated = !!process.env.QY_TEXT_REPEAT;
  const raw = repeated ? '附录\n\n这里是一封重复印制的书信。\n\n'.repeat(count) : Array.from({length:count}, (_, idx) =>
    '第' + (idx + 1) + '章 ' + (idx + 1 === count ? '归航' : '邮筒') + '\n\n' +
    '早上好，第' + (idx + 1) + '封信到了。' + '停在渡口的船已经起航，今天会有新信吗？'.repeat(11)
  ).join('\n\n');
  const buffer = Buffer.from(raw);
  const metrics = {width, count, bytes:buffer.length, repeated};
  const start = (label, file = false) => page.evaluate(({label,waitForFile}) => {
    const gaps = [];
    let begin, last, timer, result;
    const tick = () => {
      const next = performance.now();
      gaps.push(next - last);
      last = next;
    };
    const finish = () => {
      if (result) return result;
      if (!timer) throw new Error('未收到文件变更事件');
      observer.disconnect();
      clearInterval(timer);
      tick();
      result = {ms:Math.round(last - begin), maxInterval:Math.round(Math.max(...gaps))};
      return result;
    };
    // 按目标文字写入页面的时刻结束，避免自动化框架等待元素时的退避间隔影响结果。
    const observer = new MutationObserver(() => {
      if (document.body.textContent.includes(label)) finish();
    });
    const measure = () => {
      begin = last = performance.now();
      timer = setInterval(tick, 10);
      observer.observe(document.body,{subtree:true,childList:true,characterData:true});
    };
    // 从浏览器收到文件开始，排除 Playwright 将合成字节传进浏览器的开销。
    if (waitForFile) document.addEventListener('change', measure, {once:true,capture:true});
    else measure();
    window.endImportProbe = finish;
  }, {label,waitForFile:file});
  const finish = () => page.evaluate(() => window.endImportProbe());
  const preview = async label => {
    await page.goto(origin + '/knowledge?tab=shelf&openImport=1');
    const cancel = process.env.QY_TEXT_CANCEL && label.startsWith('确认入架');
    const title = page.getByLabel('书名，留空自动识别');
    const author = page.getByLabel('作者，选填');
    if (cancel) {
      await title.fill('海岸来信');
      await author.fill('纸船');
    }
    const event = page.waitForEvent('filechooser');
    await page.getByText('选择文件', {exact:true}).first().click();
    const chooser = await event;
    await start(label,true);
    await chooser.setFiles({name:'letters.txt', mimeType:'text/plain', buffer});
    if (cancel) {
      await page.getByText('停止预览', {exact:true}).click({timeout:7000});
      await page.getByText('letters.txt',{exact:true}).waitFor();
      assert.equal(await title.inputValue(),'海岸来信');
      assert.equal(await author.inputValue(),'纸船');
      assert.equal(await page.getByText('已停止预览。',{exact:true}).count(),0);
      await capture('letters-cancelled');
      metrics.cancelled = await finish();
      await start(label);
      await page.getByText('预览章节', {exact:true}).click();
    }
    await page.getByText(label, {exact:true}).first().waitFor();
    const measured = await finish();
    if (cancel) {
      await page.getByText('《海岸来信》',{exact:true}).first().waitFor();
      await page.getByText('纸船',{exact:true}).first().waitFor();
    }
    return measured;
  };
  const confirm = '确认入架 (' + count + ' 节)';
  metrics.preview = await preview(confirm);
  await capture('letters-preview');
  if (repeated) {
    await page.getByText(new RegExp('发现 ' + (count-1) + ' 节内容')).first().waitFor();
    const skip = page.getByRole('switch',{name:'跳过重复小节'});
    await skip.click();
    await page.getByText('确认入架 (1 节)',{exact:true}).waitFor();
    await skip.click();
    await page.getByText(confirm,{exact:true}).first().waitFor();
  } else if (process.env.QY_TEXT_INSPECT) await inspectChapters(page, capture, count, false);
  await start('立即阅读');
  await page.getByText(confirm, {exact:true}).first().click();
  await page.getByText('立即阅读', {exact:true}).waitFor();
  metrics.save = await finish();
  await capture('letters-saved');
  metrics.duplicate = await preview('打开已有版本');
  await capture('letters-duplicate');
  if (repeated) {
    await page.getByText(/正文与书架里的.*相同/).first().waitFor();
  } else if (process.env.QY_TEXT_INSPECT) {
    await inspectChapters(page, capture, count, true);
    await page.getByText('打开已有版本',{exact:true}).waitFor();
  }
  console.log('QY_TEXT_LONG',JSON.stringify(metrics));
}

export async function verifyTextImport({page, width, capture, origin}) {
  if (process.env.QY_TEXT_LONG) {
    return verifyLargeBook({page, width, capture, origin}, Number(process.env.QY_TEXT_LONG));
  }
  const legacy = Buffer.from('b5dad2bbd5c220d1d8baa3d3cabed60d0a0d0a' +
    'd0a1cfaac4c3c6f0d2bbd5c5bec9b4acc6b1a3acd1d8d7c5b5c6cbfeb5c4b7bdcff2d7dfc1cbd2bbb6cea1a3'.repeat(7) +
    '0d0a0d0ab5dab6fed5c220b7e7f3dd0d0a0d0a' +
    'd3cabed6bbd6b8b4c1cbbcc4d0c5b7fecef1a3acb9e9c0b4b5c4d1e0d7d3b7c9b9fdceddb6a5a1a3'.repeat(5) +
    'bab1bcfbd7d69534b235a3acd3cac6b19439e132a1a3','hex');
  const fullText = new TextDecoder('gb18030').decode(legacy);
  const sample = page.getByTestId('import-text-sample');
  const choose = async (name, buffer) => {
    await page.goto(origin + '/knowledge?tab=shelf&openImport=1');
    const event = page.waitForEvent('filechooser');
    await page.getByText('选择文件', {exact:true}).first().click();
    await (await event).setFiles({name, mimeType:'text/plain', buffer});
    await sample.waitFor();
  };
  const radio = name => page.getByRole('radio', {name, exact:true});
  const openOptions = page.getByText('切换编码', {exact:true});
  const heading = label => page.getByText('正文预览 · ' + label, {exact:true});
  const correct = async () => {
    await heading('GB18030 / GBK').waitFor();
    assert.match(await sample.textContent(), /小溪拿起一张旧船票/);
    await page.getByText('确认入架 (2 节)', {exact:true}).first().waitFor();
  };
  await choose('QYold.txt',legacy);
  await correct();
  await capture('encoding-original');
  await page.getByText('返回修改', {exact:true}).click();
  await page.getByLabel('书名，留空自动识别').fill('海边的来信');
  await page.getByLabel('作者，选填').fill('海风');
  await page.getByText('预览章节', {exact:true}).click();
  await correct();
  await radio('全书 AI 精炼').click();
  await openOptions.click();
  await radio('UTF-8').click();
  await heading('UTF-8').waitFor();
  await page.getByText(/部分字符无法识别/).waitFor();
  assert.equal(await radio('全书 AI 精炼').count(),0);
  assert.match(await sample.textContent(), /�/);
  await capture('encoding-warning');
  await radio('GB18030 / GBK').click();
  await correct();
  await page.getByText('《海边的来信》', {exact:true}).first().waitFor();
  await page.getByText('海风', {exact:true}).first().waitFor();
  await radio('自动识别').click();
  await correct();
  await page.getByText('收起', {exact:true}).first().click();
  await page.getByText('确认入架 (2 节)', {exact:true}).first().click();
  await page.getByText('立即阅读', {exact:true}).click();
  await page.waitForFunction(() => document.querySelector('foliate-view')?.renderer?.getContents()
    .some(({doc}) => doc?.body?.innerText.includes('小溪拿起一张旧船票')));
  await capture('encoding-reader');
  await choose('letter.txt',Buffer.from(fullText));
  await heading('UTF-8').waitFor();
  await page.getByText('打开已有版本',{exact:true}).waitFor();
  await capture('encoding-duplicate');
  await choose('letter.md',Buffer.from('# 沿海手记\n\n## 第一章 读信\nhello, 邮局！\n\n## 第二章 乘风\nGood morning 🐳','utf16le').swap16());
  await heading('UTF-16 BE').waitFor();
  assert.match(await sample.textContent(),/邮局/);
  await capture('encoding-markdown');
  // 一章在书架已有，另一章超长而被拆成两节，保存后报告实际新增章数。
  const supplement = fullText.split('第二章 风筝')[0] + '第二章 云朵\n\n' + '海风吹散了清晨的薄雾。'.repeat(200);
  await choose('supplement.txt',Buffer.from(supplement));
  await page.getByText('确认入架 (3 节)',{exact:true}).first().waitFor();
  const skip = page.getByRole('switch',{name:'跳过重复小节'});
  assert.equal(await skip.getAttribute('aria-checked'),'false');
  await skip.click();
  await page.getByText('确认入架 (2 节)',{exact:true}).first().click();
  await page.getByText(/已入架 1 章 · 2 节.*已跳过 1 节重复内容/).waitFor();
  assert.equal(await page.evaluate(() => navigator.serviceWorker.controller?.state), 'activated');
  assert.equal(await page.getByTestId('offline-shell-notice').count(),0);
  await capture('encoding-supplement');
  console.log(width, '断网导入 GB18030、异常预览、手动切换、元数据、跨编码查重和 UTF-16 BE 通过');
}
