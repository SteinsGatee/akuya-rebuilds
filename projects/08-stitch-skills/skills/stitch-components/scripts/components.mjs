// Inject the active renderer. The host app owns navigation, effects and business logic.
import screens from './screens.mjs';

export function createWeb(React, controls={}) {
  const h=React.createElement;
  return function Screen({page=0,onAction=()=>{}}) {
    function render(node,key) {
      if(typeof node==='string') return node;
      const {tag,web,attr,action,children}=node;
      const props={key,...attr,style:web};
      if(tag==='form') props.onSubmit=e=>e.preventDefault();
      if(tag==='a'||tag==='button') {
        if(tag==='a') props.href='#';
        if(tag==='button') props.type='button';
        props.onClick=e=>{e.preventDefault();onAction(page,action);};
      } else if(action) props.onChange=e=>onAction(page,action,e.currentTarget.value);
      return h(controls[tag]??tag,props,...children.map(render));
    }
    return render(screens[page].root,'root');
  };
}

export function createNative(React,Native) {
  const h=React.createElement;
  const {View,Text,TextInput,Pressable,ScrollView,Image}=Native;
  return function Screen({page=0,onAction=()=>{}}) {
    function render(node,key) {
      if(typeof node==='string') return h(Text,{key},node);
      const {tag,native,attr,action,children}=node;
      const {color,fontSize,fontWeight,textAlign,lineHeight,letterSpacing,...box}=native;
      const ink={color,fontSize,fontWeight,textAlign,lineHeight,letterSpacing};
      const label=attr['aria-label']||attr.alt||attr.placeholder;
      if(tag==='img'&&attr.src) return h(Image,{key,source:{uri:attr.src},accessibilityLabel:label,style:box});
      if(tag==='input'||tag==='textarea') return h(TextInput,{key,placeholder:attr.placeholder,multiline:tag==='textarea',
        accessibilityLabel:label,style:{...box,...ink},onChangeText:value=>onAction(page,action,value)});
      const content=children.map((child,i)=>typeof child==='string'?h(Text,{key:i,style:ink},child):render(child,i));
      if(action) return h(Pressable,{key,accessibilityRole:'button',accessibilityLabel:label,
        onPress:()=>onAction(page,action),style:box},...content);
      return h(View,{key,style:box},...content);
    }
    return h(ScrollView,null,render(screens[page].root,'root'));
  };
}
