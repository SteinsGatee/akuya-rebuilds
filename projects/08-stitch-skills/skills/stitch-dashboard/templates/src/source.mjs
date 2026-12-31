export function validate(dataset) {
  const {rows,fields,group,measure}=dataset
  if(!Array.isArray(fields)||!Array.isArray(rows)||!fields.length) throw Error('请提供字段和记录数组')
  const keys=new Set(fields.map(field=>field.key))
  if(keys.size!==fields.length||!keys.has(group)||!keys.has(measure)||group===measure||
    fields.some(f=>!f.key||typeof f.label!=='string'||!f.label.trim()))throw Error('请检查分组列、指标列和字段名称')
  for(const [i,row] of rows.entries()) {
    if(!row||!fields.every(f=>['number','string','boolean'].includes(typeof row[f.key]))||
      !Number.isFinite(row[measure])||row[measure]<0||!String(row[group]).trim())throw Error('第 '+(i+1)+' 行有缺失字段或数值无效')
  }
  return dataset
}

// Optional public reads only. No signer, key material, transaction or wallet connection.
export async function chainRead(endpoint,account,signal) {
  const url=new URL(endpoint)
  if(!(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname))||
    url.username||url.password||!/^0x[\da-f]{40}$/i.test(account))throw Error('请核对节点地址和公开地址')
  const read=async(method,params,id)=>{
    const res=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id,method,params}),signal,redirect:'error',credentials:'omit'})
    if(!res.ok)throw Error('节点返回 HTTP '+res.status)
    const answer=await res.json()
    if(answer.id!==id||answer.jsonrpc!=='2.0'||!/^0x[\da-f]+$/i.test(answer.result))throw Error('节点响应无效')
    return answer.result
  }
  const block=await read('eth_blockNumber',[],1)
  const wei=await read('eth_getBalance',[account,block],2)
  return {block:BigInt(block).toString(),wei:BigInt(wei).toString()}
}
