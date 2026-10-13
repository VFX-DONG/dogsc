(() => {
  const pages = {
    e0QT65: ['projects', '项目管理'], K3Mhwj: ['export', '导出作品'],
    oVhlo: ['settings', '设置'], LZnHI: ['editor', '返回编辑器'],
    eZafq: ['editor', '关闭导出窗口'], L1M35: ['editor', '关闭设置窗口'],
    v89cm: ['editor', '完成设置'], zpDdl: ['editor', '取消导出']
  };
  function go(page) {
    if (parent !== window) parent.postMessage({ type: 'dogsc-reference-page', page }, location.origin);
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
  const folder = document.querySelector('[data-pencil-id="Uzprq"]');
  if (folder) { folder.setAttribute('title', '创建文件夹'); folder.setAttribute('aria-label', '创建文件夹'); }
})();
