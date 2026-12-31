import React,{useEffect,useState} from 'react'
import * as RN from 'react-native'
import routes from './routes.json'
import {createNative} from './screens/components.mjs'
import {navigate} from './navigation.mjs'
const Screen=createNative(React,RN)
const styles=RN.StyleSheet.create({
  fill:{flex:1,backgroundColor:'#e6ebef'},
  title:{padding:16,fontSize:20,fontWeight:'700',color:'#163b5e'},
  control:{padding:14,marginHorizontal:16,marginVertical:4,backgroundColor:'#143f68',borderRadius:10},
  label:{textAlign:'center',fontWeight:'600',color:'#fff'}
})
export default function App({onAction=()=>{}}) {
  const [history,setHistory]=useState([0])
  const page=history.at(-1),current=routes[page]
  function open(id){setHistory(previous=>navigate(previous,id,routes.length))}
  useEffect(()=>{
    if(RN.Platform.OS!=='android')return
    const event=RN.BackHandler.addEventListener('hardwareBackPress',()=>{
      if(history.length===1)return false
      open('back');return true
    })
    return ()=>event.remove()
  },[history.length])
  const button=(text,target)=><RN.Pressable key={text} accessibilityRole="button" style={styles.control} onPress={()=>open(target)}>
    <RN.Text style={styles.label}>{text}</RN.Text>
  </RN.Pressable>
  return <RN.SafeAreaView style={styles.fill}>
    <RN.Text accessibilityRole="header" style={styles.title}>{current.title}</RN.Text>
    <Screen key={page} page={page} onAction={(index,id,value)=>{
      const dest=current.routes[id]
      if(dest!=null)open(dest)
      else onAction(index,id,value)
    }}/>
    {current.missing.map(link=>button(link.label,link.target))}
    {history.length>1&&button('返回','back')}
  </RN.SafeAreaView>
}
