import { createServer } from 'node:http';

export function shop() {
  return createServer((req, res) => {
    if (req.url === '/delivery.csv') {
      res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="delivery.csv"' });
      res.end('sku,quantity\nPaper-12,3\n');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
      <html lang="zh"><title>柜台偏好</title>
      <style>body{max-width:460px;margin:5rem auto;font:18px/1.6 system-ui;color:#132f35}label{display:block;margin:20px 0}input,select,button{font:inherit;padding:6px 10px}button{background:#165d56;color:white;border:0}</style>
      <h1>纸品柜台</h1>
      <p id="notice"></p>
      <label>收货城市 <input id="city"></label>
      <select aria-label="送达时段" id="slot"><option>上午</option><option>下午</option></select>
      <button id="save">记住偏好</button><p><a href="/delivery.csv" download>下载发货单</a></p>
      <script>
        const notice = document.getElementById('notice');
        notice.textContent = localStorage.preference || '暂无偏好';
        document.getElementById('save').onclick = () => {
          notice.textContent = localStorage.preference = document.getElementById('city').value + ' · ' + document.getElementById('slot').value;
        };
      </script></html>`);
  });
}

if (import.meta.main) shop().listen(4319, '127.0.0.1', () => console.log('http://127.0.0.1:4319'));
