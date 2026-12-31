const plain = s => s.replaceAll(/[\n\r]/g,' ').replaceAll(/[<>[\]`*_]/g,'');
export function direction(views) {
  const desktop = views[0].before, phone = views[1].before;
  const profile = desktop.profile, name=plain(profile.subject);
  const lead = profile.lead ?? profile.actions[0];
  const strategy = {
    '数据表格':'把查询、单位和行操作与数据对齐。缩窄窗口后优先保留行标识和关键数值。',
    '表单':'保持标签靠近输入，提交按钮跟在最后一个必填项后。检查输入错误和键盘顺序。',
    '阅读页':'正文和图注要能连续阅读。对照首段与最长段落，检查行长和移动端换行。',
    '操作页':'先让人找到要处理的对象，再把最常用的动作放到对象旁边。'
  };
  const labels = [
    ['布局与节奏',['overflow','reflow','measure','rhythm-padding','rhythm-border-radius']],
    ['颜色与图像',['contrast','decoration','depth','alt']],
    ['文字与控件',['name','outline','type','target','scale','leading','copy']],
    ['动态效果',['motion']]
  ];
  const lines = ['# '+name+' · 修订建议','',strategy[profile.kind],''];
  if (lead) lines.push('先验证「'+plain(lead)+'」这条路径。' +
    (profile.accent ? '保留现有强调色 `'+profile.accent+'`，检查是否有次要操作在争夺注意力。' : '检查它在两个视口中是否都容易找到。'),'');
  const seen = new Set();
  for (const [category, types] of labels) {
    const group = [...phone.issues,...desktop.issues].filter(x=>types.includes(x.type));
    if (!group.length) continue;
    lines.push('## '+category,'');
    for (const issue of group) {
      if (seen.has(issue.type)) continue;
      seen.add(issue.type);
      lines.push('- `'+plain(issue.selector)+'`　'+plain(issue.evidence)+'。'+issue.advice);
    }
    lines.push('');
  }
  if (!seen.size) lines.push('当前检查没有发现需要改动的地方。保留页面结构，用实际操作验证。','');
  if (desktop.uncertain || phone.uncertain) lines.push('图片、透明层或渐变背景上的文字需要人工读图，颜色检测未自动下结论。','');
  const action=lead ? '「'+plain(lead)+'」' : '主要动作';
  lines.push('## 复核方式','', '用键盘和手机各完成一次'+action+'。观察成功反馈，随后验证一次空数据或失败状态。对照报告中仍需处理的项目。','');
  return lines.join('\n');
}
