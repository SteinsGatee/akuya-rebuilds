import { withSpace } from '../api.mjs';

export async function verifyOrder(browser,url) {
  const choice=await browser.open(url);
  await choice.fill({label:'收货城市'},'杭州');
  await choice.select({role:'combobox',name:'送达时段'},'下午');
  await choice.click({role:'button',name:'记住偏好'});
  const saved = await choice.waitFor({text:'杭州 · 下午'});

  const other=await browser.open(saved.url);
  const assessment=await other.read();
  if (!assessment.text.includes('杭州 · 下午')) throw Error('重新打开后偏好未保存');
  await other.close();
  const receipt = await choice.download({role:'link',name:'下载发货单'},'JS-发货单.csv');
  const image = await choice.capture('JS-收货偏好.png',true);
  return {destination:'杭州 · 下午',files:[receipt.file,image.file]};
}

if (import.meta.main) {
  console.log(await withSpace('shop',browser=>verifyOrder(browser,'http://127.0.0.1:4319/')));
}
