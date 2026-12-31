export function navigate(history,destination,count) {
  if(destination==='back')return history.length>1?history.slice(0,-1):history
  if(!Number.isInteger(destination)||destination<0||destination>=count)throw Error('未知屏幕')
  if(history.at(-1)===destination)return history
  return [...history,destination]
}
