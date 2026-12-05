import { Crop, Move } from 'lucide-react';
import { t } from '../i18n';

export type ViewportTool = 'transform' | 'crop' | null;
export default function ViewportTools({value,onChange,disabled=false}:{value:ViewportTool;onChange:(value:ViewportTool)=>void;disabled?:boolean}) {
  return <div className="viewport-tools" role="toolbar" aria-label={t('视口编辑工具')} aria-orientation="vertical">
    {([['transform',Move,'变换编辑'],['crop',Crop,'裁剪']] as const).map(([id,Icon,label])=><button type="button" key={id}
      aria-label={t(label)} title={t(label)} aria-pressed={value===id} disabled={disabled}
      onClick={()=>onChange(value===id?null:id)}><Icon size={19} strokeWidth={1.6}/></button>)}
  </div>;
}
