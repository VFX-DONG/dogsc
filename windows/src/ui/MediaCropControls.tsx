import type { MediaCrop } from '../model';
import { NumberSlider } from './NumberSlider';
import { t } from '../i18n';

export const fullMediaCrop: MediaCrop = {x:0,y:0,width:1,height:1};
/** Values are normalized to the original media; edits never alter that file. */
export function MediaCropControls({value,onChange}:{value?:MediaCrop;onChange:(crop:MediaCrop)=>void}) {
  const crop={...fullMediaCrop,...value};
  return <section className="media-crop-controls">
    <h3>{t('素材裁剪')}</h3>
    {(['x','y','width','height'] as const).map((key,i)=><NumberSlider key={key}
      label={t(['裁剪左侧','裁剪顶部','裁剪宽度','裁剪高度'][i])}
      value={crop[key]*100} unit="%" step={0.01}
      min={i<2?0:0.01} max={100*(key==='x'?1-crop.width:key==='y'?1-crop.height:key==='width'?1-crop.x:1-crop.y)}
      defaultValue={i<2?0:100} onChange={v=>onChange({...crop,[key]:v/100})} />)}
    <button className="button full" onClick={()=>onChange({...fullMediaCrop})}>{t('重置裁剪')}</button>
  </section>;
}
