// The same declarations drive validation and the MCP inventory.
const actions = {
  open: ['打开授权地址，新建标签页。', 'url'],
  tabs: ['列出标签。'],
  activate: ['切换到已有标签并读取页面。', 'tab'],
  navigate: ['在已有标签中访问授权地址。','tab','url'],
  back: ['返回上一页。', 'tab'],
  forward: ['前进到下一页。','tab'],
  reload: ['重新载入页面。','tab'],
  close: ['关闭标签。', 'tab'],
  snapshot: ['列出主页面和已授权子页面的文字及控件，替换该标签旧引用。', 'tab'],
  locate: ['通过角色、关联标签、文字、占位符或测试标识定位一个可操作控件。', 'tab', 'by'],
  click: ['点击控件，可触发表单提交。仅执行用户授权的动作。', 'tab', 'ref'],
  dblclick: ['双击控件。','tab','ref'],
  hover: ['悬停查看菜单或提示。','tab','ref'],
  check: ['勾选复选框或选中单选框。','tab','ref'],
  uncheck: ['取消勾选复选框。','tab','ref'],
  fill: ['在普通输入框填入文字。密码等字段需手动处理。', 'tab', 'ref', 'text'],
  select: ['按可见选项名称选择下拉项。', 'tab', 'ref', 'label'],
  press: ['向页面控件发送单次按键。', 'tab', 'ref', 'key'],
  scroll: ['按像素滚动页面，正值向下。','tab','pixels'],
  wait: ['等待主页面出现指定文字。','tab','text'],
  wait_for: ['等待指定组件出现、隐藏、挂载或移除。','tab','by','state?','timeoutMs?'],
  wait_url: ['等待当前来源与路径匹配，忽略查询和片段。','tab','url','timeoutMs?'],
  screenshot: ['返回 PNG 预览，遮挡输入框。', 'tab','fullPage?'],
  capture: ['把带遮挡的 PNG 存入空间导出目录，拒绝覆盖。','tab','filename','fullPage?'],
  download: ['点击明确指定的下载控件，保存至本空间，不自动打开。','tab','ref','filename'],
  run_steps: ['顺序执行已授权的结构化步骤，返回最后一步。遇错即停。','steps']
};

const str = {type:'string'};
const by = {
  type:'object',
  properties: {frame:str,role:str,name:str,label:str,placeholder:str,text:str,testId:str,index:{type:'integer',minimum:0}},
  additionalProperties:false,
  description:'使用 {role,name}、{label}、{placeholder}、{text} 或 {testId}；可加 frame 和从 0 开始的 index。'
};
const types = {
  by,
  state:{type:'string',enum:['attached','visible','hidden','detached']},
  key:{type:'string',enum:['Enter','Escape','ArrowUp','ArrowDown','Tab','Space']},
  timeoutMs:{type:'integer',minimum:1,maximum:60000}, pixels:{type:'integer',minimum:-30000,maximum:30000},
  fullPage:{type:'boolean'},
  steps:{type:'array',minItems:1,maxItems:50,items:{type:'object',required:['action'],
    properties:{action:{type:'string',enum:Object.keys(actions).filter(k=>k!=='run_steps')},target:{anyOf:[str,by]},as:str}},
    description:'每步由 action 与同名工具的输入组成。可用 target 指定可见名称或定位条件，as 给标签命名。'}
};

export const tools = Object.entries(actions).map(([name, [description, ...keys]]) => ({
  name, description, inputSchema:{
    type:'object', properties:Object.fromEntries(keys.map(k=>{
      const key = k.replace(/\?$/, '');
      return [key,types[key]??str];
    })), required:keys.filter(k=>!k.endsWith('?')), additionalProperties:false
  }
}));
const schemas = new Map(tools.map(t=>[t.name,t.inputSchema]));

export function validate(action, args) {
  const schema = schemas.get(action);
  if (!schema) throw Error('不支持的操作');
  if (!args || typeof args !== 'object' || Array.isArray(args) || schema.required.some(k=>!(k in args))) {
    throw Error('需要参数 ' + schema.required.join(', '));
  }
  for (const [key,value] of Object.entries(args)) {
    if (!Object.hasOwn(schema.properties,key)) throw Error('参数不受支持');
    const spec = schema.properties[key];
    if (spec.type === 'integer' ? !Number.isInteger(value) || value < spec.minimum || value > spec.maximum :
        spec.type === 'array' ? !Array.isArray(value) || value.length < spec.minItems || value.length > spec.maxItems :
        spec.type === 'object' ? !value || typeof value!=='object' || Array.isArray(value) :
        typeof value !== spec.type || (spec.enum && !spec.enum.includes(value))) throw Error('无效的参数 ' + key);
  }
}

// Batch is a list of the same operations as interactive MCP, never executable JavaScript.
export async function steps(cabinet, plan, emit = () => {}, manual = null) {
  validate('run_steps',{steps:plan});
  const aliases = new Map(), pages = new Map();
  let last, active;
  for (const [i, step] of plan.entries()) {
    const {action, target, as, ...args} = step;
    if (action === 'run_steps' || !Object.hasOwn(actions,action)) throw Error('不支持嵌套或未知步骤');
    if (as && (typeof as !== 'string' || aliases.has(as))) throw Error('标签别名必须唯一');
    if (schemas.get(action).required.includes('tab')) args.tab = aliases.get(args.tab) ?? args.tab ?? active;
    try {
      if (target !== undefined) {
        if (!schemas.get(action).required.includes('ref') || args.ref) throw Error('此操作不能指定 target');
        if (typeof target === 'string') {
          const found = pages.get(args.tab)?.items?.filter(item=>item.name === target && item.ref);
          if (found?.length !== 1) throw Error('按名称未找到唯一控件，请指定定位条件');
          args.ref = found[0].ref;
        } else {
          validate('locate',{tab:args.tab,by:target});
          args.ref = (await cabinet.execute('locate',{tab:args.tab,by:target})).ref;
        }
      }
      validate(action,args);
      if (manual) await manual(i+1,action);
      last = await cabinet.execute(action,args);
      if (last.tab) {
        active = last.tab;
        if (as) aliases.set(as,active);
        if (last.items) pages.set(active,last);
      }
      if (last.closed) {
        pages.delete(last.closed);
        if (active === last.closed) active=undefined;
      }
      emit(last);
    } catch (error) {
      if (error.name === 'TimeoutError') throw Error('第 ' + (i+1) + ' 步等待超时');
      throw Error('第 ' + (i+1) + ' 步 ' + action + ' 失败。' +
        (/^[\u4e00-\u9fff]/.test(error.message) ? error.message : '请检查页面和控件状态'));
    }
  }
  return last;
}
