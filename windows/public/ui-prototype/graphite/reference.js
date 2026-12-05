(() => {
  const pages = {
    e0QT65: ['projects', '项目管理'], K3Mhwj: ['export', '导出作品'],
    f7w2W7: ['settings', '设置'], LZnHI: ['editor', '返回编辑器'],
    AJTSe: ['media-menu', '查看更多菜单设计'],
    qwpOS: ['motion-empty', '查看运镜面板未选状态'],
    SWw9D: ['motion-menu', '查看缩放添加菜单'],
    TUjTE: ['motion-selected', '查看缩放片段参数设计'],
    MTz5S: ['motion-selected', '预览添加后的参数面板（不实际添加）'],
    eZafq: ['editor', '关闭导出窗口'], L1M35: ['editor', '关闭设置窗口'],
    v89cm: ['editor', '完成设置'], zpDdl: ['editor', '取消导出']
  };
  function go(page) {
    if (parent !== window) parent.postMessage({ type: 'dogsc-reference-page', page }, location.protocol === 'file:' ? '*' : location.origin);
    else location.href = `${page}.html`;
  }
  Object.entries(pages).forEach(([id, [page, label]]) => {
    const el = document.querySelector(`[data-pencil-id="${id}"]`);
    if (!el) return;
    el.dataset.referenceLink = page;
    el.setAttribute('role', 'button'); el.tabIndex = 0;
    el.setAttribute('aria-label', label); el.setAttribute('title', label);
    el.addEventListener('click', () => go(page));
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(page); }
    });
  });
  const hints = {tK9vV:'实时查看：已开启。设计约定：关闭后按钮恢复灰色，实际画面红框消失；此页仅作静态参考。', unfdT:'设计约定：双击编辑基础名称；Enter / 失焦保存，Esc 取消。此参考页不执行编辑。', eLPoa:'预览画质：原画', YnLv9:'光标悬停预览', VbHWy:'监视器模式：嵌入式', m5q6U4:'吸附：开启'};
  Object.entries(hints).forEach(([id, title]) => { const el = document.querySelector(`[data-pencil-id="${id}"]`); if(el) el.title = title; });
  const folder = document.querySelector('[data-pencil-id="Uzprq"]');
  if (folder) { folder.setAttribute('title', '创建文件夹'); folder.setAttribute('aria-label', '创建文件夹'); }
})();
