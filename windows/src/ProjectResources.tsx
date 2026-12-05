import { useEffect, useState } from "react";
import { FolderOpen, Info, MoreHorizontal, Trash2 } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Dialog } from "./ui/primitives";
import { t, translateMessage } from "./i18n";
import { formatSize } from "./exportHistory";

export interface ResourceFile { id: string; path: string; size: number | null; external: boolean; missing: boolean; references: string[]; candidate: boolean }
export interface ResourceOverview { materialCount: number; token: string; projectPath: string; resourceDirectory: string; resources: ResourceFile[] }
export function ResourceMenu({ disabled, onOverview, onClean, onOpen }: { disabled: boolean; onOverview: () => void; onClean: () => void; onOpen: () => void }) {
  return <DropdownMenu.Root><DropdownMenu.Trigger asChild><button className="icon-button" disabled={disabled} aria-label={t("项目资源操作")} title={t("项目资源操作")}><MoreHorizontal size={16}/></button></DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content className="graphite-menu" align="end" sideOffset={5}>
      <DropdownMenu.Item className="graphite-menu-item" onSelect={onOverview}><Info size={14}/>{t("显示项目资源信息")}</DropdownMenu.Item>
      <DropdownMenu.Item className="graphite-menu-item" onSelect={onOpen}><FolderOpen size={14}/>{t("打开资源目录")}</DropdownMenu.Item>
      <DropdownMenu.Separator className="graphite-menu-separator"/>
      <DropdownMenu.Item className="graphite-menu-item danger" onSelect={onClean}><Trash2 size={14}/>{t("清理未使用素材")}</DropdownMenu.Item>
    </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>;
}
export default function ProjectResources({ initialCleanup, load, clean, onClose, onOpen }: {
  initialCleanup: boolean; load: () => Promise<ResourceOverview>;
  clean: (overview: ResourceOverview, ids: string[]) => Promise<{deleted: number; bytes: number; failures: string[]}>;
  onClose: () => void; onOpen: () => void;
}) {
  const [overview,setOverview]=useState<ResourceOverview|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState("");
  const [cleanup,setCleanup]=useState(initialCleanup),[selected,setSelected]=useState<string[]>([]),[ack,setAck]=useState(false);
  const [result,setResult]=useState<{deleted:number;bytes:number;failures:string[]}|null>(null);
  async function refresh() {
    setBusy(true);setError("");setAck(false);
    try { const next=await load();setOverview(next);setSelected(next.resources.filter(r=>r.candidate).map(r=>r.id)); }
    catch(e){setError(translateMessage(String(e)));}finally{setBusy(false);}
  }
  useEffect(()=>{void refresh();},[]);
  const resources=overview?.resources??[], candidates=resources.filter(r=>r.candidate), chosen=candidates.filter(r=>selected.includes(r.id));
  const shown=cleanup?candidates:resources;
  async function execute() {
    if(!overview||!ack||!chosen.length)return;
    setBusy(true);setError("");
    try { setResult(await clean(overview,chosen.map(r=>r.id)));setAck(false);setSelected([]);setOverview(null); }
    catch(e){setError(translateMessage(String(e)));setAck(false);}finally{setBusy(false);}
  }
  return <Dialog title={t(cleanup?"清理磁盘文件":"项目资源概览")} icon={cleanup?Trash2:Info} onClose={()=>{if(!busy)onClose();}} wide className="resources-dialog">
    <div className="resources-body" aria-busy={busy}>
      {overview&&<><div className="resource-path"><span>{t("项目路径")}</span><code title={overview.projectPath}>{overview.projectPath}</code><button className="text-button" disabled={busy} onClick={onOpen}><FolderOpen size={14}/>{t("打开资源目录")}</button></div>
        <div className="resource-summary"><span>{t("素材：{count}",{count:overview.materialCount})}</span><span>{t("{count} 个资源文件",{count:resources.length})}</span><span>{t("可统计占用：{size}",{size:formatSize(resources.reduce((s,r)=>s+(r.size??0),0))})}</span><span>{t("被引用：{count}",{count:resources.filter(r=>r.references.length).length})}</span><span>{t("缺失：{count}",{count:resources.filter(r=>r.missing).length})}</span></div>
        <p className="fine-print">{t("按实际文件去重；停用效果仍算引用。旧项目未记录的外部原文件无法反推，不在本次清单中。")}</p>
        {cleanup&&<p className="resource-warning">{t("永久删除勾选的内部资源及外部原文件，不进入回收站。其他项目若使用这些外部文件也会受影响。清理后将清空撤销记录。")}</p>}
        {cleanup&&candidates.length>0&&<label className="resource-select-all"><input type="checkbox" disabled={busy} checked={selected.length===candidates.length} onChange={e=>{setSelected(e.target.checked?candidates.map(r=>r.id):[]);setAck(false);}}/>{t("全选候选文件")}</label>}
        <div className="resource-list" role="list">{shown.map(r=><label className={`resource-row ${r.missing?"missing":""}`} key={r.id} role="listitem">
          {cleanup&&<input type="checkbox" disabled={busy} checked={selected.includes(r.id)} onChange={e=>{setSelected(ids=>e.target.checked?[...ids,r.id]:ids.filter(id=>id!==r.id));setAck(false);}}/>}
          <div><strong>{r.path.split(/[\\/]/).at(-1)} <small>{t(r.external?"外部原文件":"内部资源")}</small></strong><code title={r.path}>{r.path}</code><span>{r.missing?t("文件缺失"):r.references.length?r.references.map(translateMessage).join(" · "):r.candidate?t("未引用"):t("保留：非媒体文件或链接路径")}</span></div><span>{r.size===null?"—":formatSize(r.size)}</span>
        </label>)}{!shown.length&&<p className="resource-empty">{t(cleanup?"没有可清理的未引用文件":"项目暂无资源")}</p>}</div>
        {cleanup&&chosen.length>0&&<label className="resource-ack"><input type="checkbox" checked={ack} disabled={busy} onChange={e=>setAck(e.target.checked)}/>{t("确认永久删除所选 {count} 个文件（{size}），包括外部原文件",{count:chosen.length,size:formatSize(chosen.reduce((s,r)=>s+(r.size??0),0))})}</label>}
      </>}
      {busy&&<p role="status">{t("正在检查或整理项目资源…")}</p>}
      {error&&<p className="resource-warning" role="alert">{error}</p>}
      {result&&<div role="status"><p>{t("已永久删除 {count} 个文件，释放 {size}",{count:result.deleted,size:formatSize(result.bytes)})}</p>{result.failures.length>0&&<><p>{t("以下文件删除失败，可重新扫描后重试：")}</p><pre className="resource-failures">{result.failures.join("\n")}</pre></>}</div>}
    </div>
    <footer><button className="button" disabled={busy} onClick={()=>{setResult(null);void refresh();}}>{t("重新扫描")}</button><span className="spacer"/><button className="button" disabled={busy} onClick={onClose}>{t("关闭")}</button>{!cleanup&&overview&&<button className="button" disabled={busy} onClick={()=>setCleanup(true)}>{t("清理磁盘文件")}</button>}{cleanup&&overview&&<button className="button danger" disabled={busy||!ack||!chosen.length} onClick={()=>void execute()}>{t("永久删除所选文件")}</button>}</footer>
  </Dialog>;
}
