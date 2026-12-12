// DogSC frame composition on the GPU. Mirrors the FFmpeg export graph:
//   video layers placed on the project plane, cursor over them, canvas crop,
//   zoom window, scaled into the screen rectangle, window chrome, rounded
//   corners and a border ring, a blurred drop shadow, moved together by the
//   3D screen motion, all over the background.
// Each output pixel is traced back to the plane, so sources are resampled once.

cbuffer Frame : register(b0) {
    float4 output;        // width, height, 1/width, 1/height
    float4 screen;        // screen content rectangle in output pixels: x, y, w, h
    float4 crop;          // canvas crop on the plane, plane pixels: x, y, w, h
    float4 window;        // zoom window inside the crop, plane pixels: x, y, w, h
    float4 border_color;  // rgb, alpha
    float4 shadow;        // offset x, offset y (output px), opacity, enabled
    float4 misc;          // corner radius, border width (output px), layer count, cursor shown
    float4 cursor_rect;   // cursor sprite before the screen motion (output px): x, y, w, h
    float4 cursor_frost; // radius, blur px, material mode, opacity
    float4 cursor_tint;
    float4 layers[16];    // video layers on the plane: x, y, w, h
    float4 layer_texels[16]; // texture size of each layer: w, h, 1/w, 1/h
    float4 layer_colors[16]; // per layer: BT.709 matrix (else BT.601), full range
    float4 layer_clip[16];
    float4 layer_shape[16];
    float4 layer_card;   // radius, outline, shadow alpha, sigma (project pixels)
    float4 layer_shadow; // offset
    float4 layer_border;
    float4 blur;          // direction x, direction y (texels), sigma, radius (texels)
    float4 warp[3];       // output pixel -> pixel before the screen motion (homography rows)
    float4 extra;         // motion opacity, chrome shown, motion on, sprites in this batch
    float4 sprites[8];    // per sprite of the batch: centre x, y, width, height (output px)
    float4 sprite_params[8]; // per sprite: cos, sin of the clockwise rotation, opacity, wipe side
    float4 focus_a;       // centre x, y (0..1 of the screen), clear radius, feather (output px)
    float4 focus_b;       // linear band normal x, y; linear shape; amount
    float4 focus_c;       // dimming, blurred canvas ready, focus on, projected
    float4 focus_d;       // projection rectangle (output px): x, y, w, h
    float4 redactions[16]; // per redaction: rectangle on the plane x, y, w, h
    float4 redaction_params[16]; // spotlight: 4, effective dimming, progress, corner radius
    float4 region;        // the plane rectangle a region pass draws; redaction count
    float4 camera_rect;   // picture-in-picture camera: x, y, width, height (output px)
    float4 camera_params; // opacity, mirrored, shown, corner radius (output px)
    float4 camera_texels; // camera texture: w, h, 1/w, 1/h
    float4 camera_colors; // BT.709 matrix, full range
    float4 sprite_style[8];  // per sprite: corner radius, border width (output px), shadow opacity, shadow sigma
    float4 sprite_shadow[8]; // per sprite: shadow offset x, y (output px, before its rotation), styled card
    float4 sprite_border[8]; // per sprite: border colour (straight rgb, alpha)
    float4 backdrop;      // screen hidden, camera hidden (0..1), blurred canvas ready, blurred camera ready
    float4 backdrop_tone; // backdrop dimming; alpha remains unchanged
    float4 camera_content; // the visible part of the camera picture: u, v, width, height (0..1)
    float4 camera_style;  // border width, shadow opacity, shadow sigma, shadow offset y (output px)
    float4 frame_insets;  // the frame around the screen content: top, right, bottom, left (output px)
    float4 frame_shape;   // the framed card's outer corner radius (output px)
    float4 background_kind;  // 0 picture, 1 pattern, 2 aurora; pattern tile size, offset x, y (output px, y up)
    float4 background_extra; // pattern: base colour rgb; aurora: time, pattern scale, opacity
    float4 bg_texels;     // background video: w, h, 1/w, 1/h
    float4 bg_colors;     // background video: BT.709 matrix, full range
    float4 bg_fill;       // background video: its visible part u, v, width, height (0..1)
};

// Shader resource slots (see `slot` in lib.rs).
Texture2D<float> layer_luma[16] : register(t0);
Texture2D<float2> layer_chroma[16] : register(t16);
Texture2D<float4> cursor_sprite : register(t32); // premultiplied
Texture2D<float4> background : register(t33);
Texture2D<float> shadow_mask : register(t34);   // blurred screen alpha, half resolution
Texture2D<float> blur_source : register(t35);
Texture2D<float4> composed : register(t36);
Texture2D<float4> chrome : register(t37);       // premultiplied, the whole framed card
Texture2D<float4> sprite_images[8] : register(t38); // premultiplied, one batch
Texture2D<float4> focus_blurred : register(t46); // the canvas under the camera, blurred
Texture2D<float4> blur_source4 : register(t47);
Texture2D<float4> redaction_blurred[16] : register(t48); // each redaction's rectangle, blurred or one texel per cell
Texture2D<float4> scale_source : register(t64); // a finished frame, to scale
Texture2D<float> camera_luma : register(t65);
Texture2D<float2> camera_chroma : register(t66);
Texture2D<float4> backdrop_blurred : register(t67); // the canvas under the camera, blurred behind stickers
Texture2D<float4> camera_blurred : register(t68);   // the camera layer, blurred behind stickers
Texture2D<float4> pattern_tile : register(t69);     // premultiplied, one tile at twice its size
Texture2D<float> bg_luma : register(t70);
Texture2D<float2> bg_chroma : register(t71);
Texture2D<float4> layer_rgba[16] : register(t72);
SamplerState linear_clamp : register(s0);
SamplerState linear_border : register(s1);      // transparent outside
SamplerState linear_wrap : register(s2);

struct VertexOut {
    float4 position : SV_Position;
    float2 uv : TEXCOORD0;
};

VertexOut vs_main(uint id : SV_VertexID) {
    float2 uv = float2((id << 1) & 2, id & 2);
    VertexOut o;
    o.position = float4(uv * float2(2, -2) + float2(-1, 1), 0, 1);
    o.uv = uv;
    return o;
}

float rounded_box(float2 p, float2 half_size, float r) {
    float2 q = abs(p) - half_size + r;
    return length(max(q, 0)) + min(max(q.x, q.y), 0) - r;
}

// The Gaussian blur of a rounded box at `p` (centred, half size `half_size`,
// corner radius `r`): exact across x, sampled over y (Evan Wallace).
float2 erf2(float2 x) {
    float2 s = sign(x), a = abs(x);
    x = 1 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a;
    x *= x;
    return s - s / (x * x);
}
float rounded_box_shadow(float2 p, float2 half_size, float r, float sigma) {
    if (sigma < 0.5) return saturate(0.5 - rounded_box(p, half_size, r));
    float low = p.y - half_size.y, high = p.y + half_size.y;
    float start = clamp(-3 * sigma, low, high), end = clamp(3 * sigma, low, high);
    float step = (end - start) / 4, y = start + step * 0.5, value = 0;
    [unroll] for (int i = 0; i < 4; i++) {
        float py = p.y - y;
        float delta = min(half_size.y - r - abs(py), 0);
        float curved = half_size.x - r + sqrt(max(0, r * r - delta * delta));
        float2 integral = 0.5 + 0.5 * erf2((p.x + float2(-curved, curved)) * (0.70710678 / sigma));
        value += (integral.y - integral.x) * exp(-y * y / (2 * sigma * sigma)) / (2.50662827 * sigma) * step;
        y += step;
    }
    return value;
}

// As tagged: the recordings are BT.709 limited range; untagged video is
// BT.601, as FFmpeg reads it.
float3 yuv_to_rgb(float y, float2 c, float4 colors) {
    float cb = c.x - 128.0 / 255.0, cr = c.y - 128.0 / 255.0;
    if (colors.y == 0) {
        y = (y - 16.0 / 255.0) * (255.0 / 219.0);
        cb *= 255.0 / 224.0;
        cr *= 255.0 / 224.0;
    }
    if (colors.x > 0) return saturate(float3(y + 1.5748 * cr, y - 0.1873 * cb - 0.4681 * cr, y + 1.8556 * cb));
    return saturate(float3(y + 1.402 * cr, y - 0.344136 * cb - 0.714136 * cr, y + 1.772 * cb));
}

// Area-weighted sample: when the source is minified, average a grid of
// bilinear taps across the output pixel's footprint (no shimmering text).
float3 sample_nv12(Texture2D<float> luma, Texture2D<float2> chroma, float4 texels, float4 colors, float2 uv, float2 footprint) {
    int2 taps = clamp((int2)ceil(footprint), 1, 4);
    float2 step_uv = footprint * texels.zw / taps;
    float2 start = uv - step_uv * (taps - 1) * 0.5;
    float3 sum = 0;
    [loop] for (int ty = 0; ty < taps.y; ty++) {
        [loop] for (int tx = 0; tx < taps.x; tx++) {
            float2 at = start + step_uv * float2(tx, ty);
            sum += yuv_to_rgb(luma.SampleLevel(linear_clamp, at, 0), chroma.SampleLevel(linear_clamp, at, 0), colors);
        }
    }
    return sum / (taps.x * taps.y);
}

// The camera picture-in-picture at output pixel p (macOS): its picture's
// visible part (mirrored if asked) in a rounded rectangle, a white border
// ring outside it, over a blurred shadow; premultiplied, faded as one.
float4 camera_layer(float2 p) {
    float2 half_size = camera_rect.zw * 0.5;
    float2 center = camera_rect.xy + half_size;
    float r = min(camera_params.w, min(half_size.x, half_size.y));
    float border = camera_style.x;
    float inner = rounded_box(p - center, half_size, r);
    float4 result = 0;
    if (camera_style.y > 0) {
        float s = camera_style.y * rounded_box_shadow(p - center - float2(0, camera_style.w), half_size + border, r + border, camera_style.z);
        result = float4(0, 0, 0, s);
    }
    if (border > 0) {
        float ring = saturate(0.5 - rounded_box(p - center, half_size + border, r + border)) * saturate(inner + 0.5);
        result = float4(1, 1, 1, 1) * ring + result * (1 - ring);
    }
    float coverage = saturate(0.5 - inner);
    if (coverage > 0) {
        float2 local = saturate((p - camera_rect.xy) / camera_rect.zw);
        if (camera_params.y > 0) local.x = 1 - local.x;
        float2 uv = camera_content.xy + local * camera_content.zw;
        float2 footprint = camera_content.zw * camera_texels.xy / camera_rect.zw;
        float4 picture = float4(sample_nv12(camera_luma, camera_chroma, camera_texels, camera_colors, uv, footprint), 1) * coverage;
        result = picture + result * (1 - picture.a);
    }
    return result * camera_params.x;
}

// The video layers at a point of the plane, averaged over `plane_per_pixel`.
float4 layers_at(float2 plane, float2 plane_per_pixel) {
    float4 content = 0;
    int count = (int)misc.z;
    [unroll] for (int i = 0; i < 16; i++) {
        if (i < count) {
            float4 r = layers[i];
            float2 delta=plane-(r.xy+r.zw*0.5);float sn=sin(layer_colors[i].w),cs=cos(layer_colors[i].w);
            float2 uv=float2(delta.x*cs+delta.y*sn,-delta.x*sn+delta.y*cs)/r.zw+0.5;
            float2 flips = layer_shape[i].zw;
            uv = (uv - 0.5) * flips + 0.5;
            float4 crop = layer_clip[i];
            float4 picture = 0;
            if (all(uv >= 0) && all(uv <= 1) && all(uv >= crop.xy) && all(uv <= crop.xy + crop.zw)) {
                float2 footprint = plane_per_pixel * layer_texels[i].xy / r.zw;
                picture = layer_colors[i].z > 0 ? layer_rgba[i].SampleLevel(linear_clamp, uv, 0) : float4(sample_nv12(layer_luma[i], layer_chroma[i], layer_texels[i], layer_colors[i], uv, footprint), 1);
                if(layer_shape[i].x>0) picture *= saturate(0.5-rounded_box((uv-0.5)*layer_texels[i].xy,layer_texels[i].xy*0.5,layer_shape[i].x));
            }
            content = picture + content * (1-picture.a);
        }
    }
    // A screen group is one media instance. Apply its decoration once after
    // combining all displays so seams never receive a second shadow or ring.
    float4 style = layer_card;
    if (count > 0 && any(style.xyz > 0)) {
        float4 r = layers[0], crop = layer_clip[0];
        float2 delta = plane - (r.xy+r.zw*0.5);
        float sn = sin(layer_colors[0].w), cs = cos(layer_colors[0].w);
        float2 local = float2(delta.x*cs+delta.y*sn,-delta.x*sn+delta.y*cs)
            - (crop.xy+crop.zw*0.5-0.5)*r.zw*layer_shape[0].zw;
        float2 half_size = crop.zw*r.zw*0.5;
        float radius = min(style.x,min(half_size.x,half_size.y));
        float inner = rounded_box(local,half_size,radius);
        content *= saturate(0.5-inner);
        if (style.y>0) {
            float ring = saturate(0.5-rounded_box(local,half_size+style.y,radius+style.y))*saturate(inner+0.5);
            content += float4(layer_border.rgb,1)*layer_border.a*ring*(1-content.a);
        }
        if (style.z>0) {
            float shadow = style.z*rounded_box_shadow(local-layer_shadow.xy,half_size,radius,style.w);
            content.a += shadow*(1-content.a);
        }
    }
    return content*layer_shape[0].y;
}

// Signed distance for a redaction patch:
// radius >= 0 -> rounded rectangle; radius < 0 -> smooth anti-aliased ellipse.
float redaction_sdf(float2 p, float2 half_size, float radius) {
    if (radius < -0.5) {
        float2 hs = max(half_size, float2(1e-4, 1e-4));
        float2 n = p / hs;
        float len_n = length(n);
        if (len_n < 1e-5) return -min(hs.x, hs.y);
        float2 grad = (n / len_n) / hs;
        return (len_n - 1.0) / max(length(grad), 1e-4);
    }
    return rounded_box(p, half_size, radius);
}

// Redactions over the video layers (under the cursor), as the FFmpeg export
// overlays each patch: black, pixelated (cell averages), blurred or optical magnifier.
float4 redact(float4 content, float2 plane, float2 plane_per_pixel) {
    float px = max(max(plane_per_pixel.x, plane_per_pixel.y), 1e-4);
    [unroll] for (int i = 0; i < 16; i++) {
        if (i < (int)region.w) {
            float4 r = redactions[i];
            float4 q = redaction_params[i];
            float2 center = r.xy + r.zw * 0.5;
            float shape_radius = q.x == 2 ? (q.w < -0.5 ? -1.0 : 0.0) : q.w;
            float d = redaction_sdf(plane - center, r.zw * 0.5, shape_radius);
            float d_px = d / px;
            // Soft outer drop shadow for optical magnifier loupes (q.x == 5)
            if (q.x == 5 && d_px > 0 && d_px < 18.0) {
                float sh = 1.0 - saturate(d_px / 18.0);
                content.rgb *= (1.0 - sh * sh * 0.36 * q.y);
            }
            float inside = q.x == 4 ? 0 : saturate(0.5 - (q.x == 5 ? d_px : d));
            if (inside > 0) {
                float2 local = saturate((plane - r.xy) / r.zw);
                float4 patch = float4(0, 0, 0, content.a);
                if (q.x == 2) {
                    // One texel per cell, drawn by the region pass; negative q.w flags an ellipse mask.
                    float2 cells = abs(q.zw);
                    patch = redaction_blurred[i].SampleLevel(linear_clamp, (floor(local * cells) + 0.5) / cells, 0);
                } else if (q.x == 3) {
                    patch = redaction_blurred[i].SampleLevel(linear_clamp, local, 0);
                } else if (q.x == 5) {
                    patch = redaction_blurred[i].SampleLevel(linear_clamp, local, 0);
                    // Crisp 2px optical inner bezel highlight
                    float rim = saturate(1.0 - abs(d_px + 1.2) / 1.6);
                    patch.rgb = lerp(patch.rgb, float3(0.92, 0.96, 1.0) * max(patch.a, 0.001), rim * 0.65);
                }
                content = lerp(content, patch, q.y * inside);
            }
        }
    }
    return content;
}

// Video layers and redactions at a point of the plane: premultiplied colour, alpha.
float4 plane_content(float2 plane, float2 plane_per_pixel) {
    return redact(layers_at(plane, plane_per_pixel), plane, plane_per_pixel);
}

// The cursor at p (before the screen motion), premultiplied: over the screen,
// its chrome and border, not clipped by them.
float4 screen_layer(float2 p, float stretch);
float4 cursor_layer(float2 p) {
    if (misc.w <= 0 || any(p < cursor_rect.xy) || any(p > cursor_rect.xy + cursor_rect.zw)) return 0;
    float4 original = cursor_sprite.SampleLevel(linear_clamp, (p - cursor_rect.xy) / cursor_rect.zw, 0);
    if (cursor_frost.z < 0.5) return original;
    float2 d = p - (cursor_rect.xy + cursor_rect.zw * 0.5);
    float radius = max(1, cursor_frost.x), distance = length(d);
    float edge = saturate(radius + 0.5 - distance);
    if (edge <= 0) return original * cursor_frost.w;
    float3 tint = cursor_tint.rgb;
    if (cursor_frost.z > 1.5) {
        float4 below = 0;
        [loop] for (int y=-2; y<=2; y++) { [loop] for (int x=-2; x<=2; x++) { below += screen_layer(p + float2(x,y)*cursor_frost.y*0.65, 1); } }
        below /= 25;
        tint = lerp(below.a > 0.001 ? below.rgb / below.a : tint, tint, 0.24);
        float rim = pow(saturate(distance / radius), 14);
        float highlight = saturate(0.55 - dot(d/radius,float2(0.35,0.55)));
        tint = lerp(tint, 1, rim * (0.22 + 0.55 * highlight));
        tint += 0.035 * highlight;
    }
    float opacity = cursor_frost.w * edge;
    return float4(tint * opacity, opacity);

}

// The screen layer at output pixel p: premultiplied colour and alpha. The
// framed card (the content and the frame's chrome around it) is clipped by
// its outer corners; the content, by its own, over the chrome.
// `stretch`: unmoved pixels per output pixel (above 1 where the motion shrinks).
float4 screen_layer(float2 p, float stretch) {
    float2 outer_xy = screen.xy - frame_insets.wx;
    float2 outer_wh = screen.zw + frame_insets.yz + frame_insets.wx;
    bool framed = any(frame_insets != 0);
    float outer_radius = framed ? frame_shape.x : misc.x;
    float d = rounded_box(p - (outer_xy + outer_wh * 0.5), outer_wh * 0.5, outer_radius) / stretch;
    float4 result = 0;
    // Border ring just outside the card, following the rounded corners.
    if (misc.y > 0 && d > -0.5) {
        float ring = saturate(misc.y / stretch + 0.5 - d) * saturate(d + 0.5);
        result = float4(border_color.rgb, 1) * border_color.a * ring;
    }
    float coverage = saturate(0.5 - d);
    if (coverage <= 0) return result;
    float content_coverage = framed
        ? saturate(0.5 - rounded_box(p - (screen.xy + screen.zw * 0.5), screen.zw * 0.5, misc.x) / stretch)
        : 1;
    float4 card = 0;
    if (content_coverage > 0) {
        float2 local = (p - screen.xy) / screen.zw;
        float2 plane = crop.xy + window.xy + local * window.zw;
        float2 plane_per_pixel = window.zw / screen.zw * stretch;
        card = plane_content(plane, plane_per_pixel) * content_coverage;
    }
    if (extra.y > 0) {
        float4 c = chrome.SampleLevel(linear_clamp, (p - outer_xy) / outer_wh, 0);
        card = card + c * (1 - card.a);
    }
    card *= coverage;
    return card + result * (1 - card.a);
}

// Pass 1: the screen's alpha, for the shadow.
float ps_mask(VertexOut v) : SV_Target {
    return screen_layer(v.uv * output.xy, 1).a;
}

// Passes 2 and 3: separable Gaussian blur of the mask.
float ps_blur(VertexOut v) : SV_Target {
    float sigma = blur.z;
    int radius = (int)blur.w;
    float sum = 0, weights = 0;
    [loop] for (int k = -radius; k <= radius; k++) {
        float w = exp(-0.5 * k * k / (sigma * sigma));
        sum += w * blur_source.SampleLevel(linear_clamp, v.uv + blur.xy * k, 0);
        weights += w;
    }
    return sum / weights;
}

float3 unwarp(float2 p) {
    float3 h = float3(p, 1);
    return float3(dot(warp[0].xyz, h), dot(warp[1].xyz, h), dot(warp[2].xyz, h));
}


// A redaction's rectangle of the video layers, at its blur plane's resolution.
float4 ps_region(VertexOut v) : SV_Target {
    return layers_at(region.xy + v.uv * region.zw, region.zw * output.zw);
}

float4 ps_blur4(VertexOut v) : SV_Target {
    float sigma = blur.z;
    int radius = (int)blur.w;
    float4 sum = 0;
    float weights = 0;
    [loop] for (int k = -radius; k <= radius; k++) {
        float w = exp(-0.5 * k * k / (sigma * sigma));
        sum += w * blur_source4.SampleLevel(linear_clamp, v.uv + blur.xy * k, 0);
        weights += w;
    }
    return sum / weights;
}

// A finished frame at another size (the monitor and the viewer share one
// frame): area-weighted when it shrinks. region: 1/source size, source pixels
// per output pixel.
float4 ps_scale(VertexOut v) : SV_Target {
    float2 footprint = region.zw;
    int2 taps = clamp((int2)ceil(footprint), 1, 4);
    float2 step_uv = footprint * region.xy / taps;
    float2 start = v.uv - step_uv * (taps - 1) * 0.5;
    float4 sum = 0;
    [loop] for (int ty = 0; ty < taps.y; ty++) {
        [loop] for (int tx = 0; tx < taps.x; tx++) {
            sum += scale_source.SampleLevel(linear_clamp, start + step_uv * float2(tx, ty), 0);
        }
    }
    return sum / (taps.x * taps.y);
}

// region: progress, kind (0 dissolve, 1 through black, 2 push), direction.
// Inputs and output are premultiplied, including transparent child timelines.
float4 ps_transition(VertexOut v) : SV_Target {
    float p=saturate(region.x);
    if (region.y > 1.5) {
        float2 a=v.uv+region.zw*p, b=v.uv+region.zw*(p-1);
        float4 ca=all(a>=0)&&all(a<1) ? scale_source.SampleLevel(linear_border,a,0) : 0;
        float4 cb=all(b>=0)&&all(b<1) ? composed.SampleLevel(linear_border,b,0) : 0;
        return ca+cb;
    }
    float4 a=scale_source.SampleLevel(linear_clamp,v.uv,0);
    float4 b=composed.SampleLevel(linear_clamp,v.uv,0);
    if (region.y > .5) return p < .5 ? lerp(a,float4(0,0,0,1),p*2) : lerp(float4(0,0,0,1),b,(p-.5)*2);
    return lerp(a,b,p);
}

float3 srgb_to_linear(float3 c) { return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4); }
float3 linear_to_srgb(float3 c) { return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(max(c, 0), 1 / 2.4) - 0.055; }

// macOS "极光流体星云": a diagonal gradient under three drifting Gaussian
// glows, blended in linear light; p in output pixels.
float3 aurora(float2 p) {
    float w = output.x, h = output.y, t = background_extra.x;
    float2 d = float2(w, -h);
    float s = saturate(dot(p - float2(0, h), d) / dot(d, d));
    float3 color = lerp(srgb_to_linear(float3(0.025, 0.085, 0.20)), srgb_to_linear(float3(0.015, 0.028, 0.075)), s);
    float3 phases[3] = { float3(0.19, 0.27, 0.56), float3(0.14, 0.22, 0.42), float3(0.11, 0.17, 0.32) };
    float4 glows[3] = { float4(0.08, 0.42, 0.96, 0.82), float4(0.08, 0.83, 0.96, 0.62), float4(0.90, 0.97, 1.00, 0.70) };
    [unroll] for (int i = 0; i < 3; i++) {
        float offset = i * 2.18;
        float2 center = float2(w * 0.5 + cos(t * phases[i].x + offset) * w * 0.36, h * 0.5 - sin(t * phases[i].y + offset * 0.73) * h * 0.34);
        float radius = max(min(w, h) * phases[i].z * background_extra.y, 1);
        float2 q = (p - center) / radius;
        float a = glows[i].a * background_extra.z * exp(-4.5 * dot(q, q));
        color = srgb_to_linear(glows[i].rgb) * a + color * (1 - a);
    }
    return linear_to_srgb(color);
}

// The canvas background at output uv.
float3 background_at(float2 uv) {
    if (background_kind.x == 3) return 0;
    if (background_kind.x == 4) { float2 tile = floor(uv * output.xy / 12); return ((int)(tile.x + tile.y) % 2 == 0) ? 0.22 : 0.32; }
    if (background_kind.x == 1) {
        // A tiled pattern from the canvas' bottom-left corner, moved by its offset.
        float2 p = uv * output.xy;
        float2 tile = float2(p.x - background_kind.z, output.y - p.y - background_kind.w) / background_kind.y;
        float4 mark = pattern_tile.SampleLevel(linear_wrap, float2(tile.x, -tile.y), 0);
        return background_extra.rgb * (1 - mark.a) + mark.rgb;
    }
    if (background_kind.x == 2) return aurora(uv * output.xy);
    return background.SampleLevel(linear_clamp, uv, 0).rgb;
}

// The background video's visible part, aspect-filled, at output uv.
float4 ps_video(VertexOut v) : SV_Target {
    float2 uv = bg_fill.xy + v.uv * bg_fill.zw;
    float2 footprint = bg_fill.zw * bg_texels.xy * output.zw;
    return float4(sample_nv12(bg_luma, bg_chroma, bg_texels, bg_colors, uv, footprint), 1);
}

// The canvas under the camera and stickers at output uv: the background, the
// screen's shadow and the screen layer. `p` returns where the pixel was before
// the screen motion; `front`, whether it is in front of the viewer.
float4 base_color(float2 uv, out float2 p, out bool front) {
    p = uv * output.xy;
    front = true;
    float4 color = float4(background_at(uv), background_kind.x == 3 ? 0 : 1);
    float opacity = 1, stretch = 1;
    if (extra.z > 0) {
        // Where this pixel was before the motion, and how much it shrank there
        // (behind the viewer: nowhere, the screen is not drawn).
        float3 h = unwarp(p);
        float3 hx = unwarp(p + float2(1, 0)), hy = unwarp(p + float2(0, 1));
        float2 q = h.xy / h.z, dx = hx.xy / hx.z - q, dy = hy.xy / hy.z - q;
        stretch = max(sqrt(abs(dx.x * dy.y - dx.y * dy.x)), 1e-3);
        front = h.z > 1e-6;
        p = front ? q : float2(-1e6, -1e6);
        opacity = extra.x;
    }
    // The screen layer: the screen over its shadow, then faded as a whole.
    float a = 0;
    if (shadow.w > 0) {
        a = shadow.z * shadow_mask.SampleLevel(linear_clamp, (p - shadow.xy) * output.zw, 0);
    }
    float4 s = screen_layer(p, stretch);
    float4 c = cursor_layer(p);
    s = c + s * (1 - c.a);
    float4 layer = float4(s.rgb, s.a + a * (1 - s.a)) * opacity * (1 - backdrop.x);
    return layer + color * (1 - layer.a);
}

// C2-continuous quintic smootherstep: zero 1st & 2nd derivatives at endpoints,
// eliminating Mach-band hard rings around focus blur & dimming boundaries.
float smootherstep01(float t) {
    t = saturate(t);
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

// The focus mask at p (before the screen motion): 1 in the clear region, 0
// outside, using a wide quintic S-curve across the feather for organic falloff.
float focus_mask(float2 p, bool front) {
    if (!front) return 0;
    float bounds_clear = 1.0;
    if (focus_c.w > 0) {
        float2 edge_dist = min(p - focus_d.xy, (focus_d.xy + focus_d.zw) - p);
        float min_edge = min(edge_dist.x, edge_dist.y);
        bounds_clear = smootherstep01((min_edge + 2.0) / max(focus_a.w * 0.25, 6.0));
        if (bounds_clear <= 0) return 0;
    }
    float2 d = p - (screen.xy + focus_a.xy * screen.zw);
    // focus_b.xy = (-sin(angle), cos(angle)); u_axis = (cos, sin), v_axis = (-sin, cos)
    float2 u_axis = float2(focus_b.y, -focus_b.x);
    float2 v_axis = focus_b.xy;
    float2 local_d = float2(dot(d, u_axis), dot(d, v_axis));
    float mode = focus_b.z;
    float distance;
    if (mode > 3.5) {
        // 4: Pill capsule (1.65:1 rounded pill with full half-height radius)
        float2 hs = float2(max(focus_a.z * 1.65, 1e-3), max(focus_a.z, 1e-3));
        distance = focus_a.z + rounded_box(local_d, hs, min(hs.x, hs.y));
    } else if (mode > 2.5) {
        // 3: Wide ellipse (1.65:1 UI bar aspect) with pixel-accurate SDF falloff
        float2 hs = float2(max(focus_a.z * 1.65, 1e-3), max(focus_a.z, 1e-3));
        float2 n = local_d / hs;
        float len_n = length(n);
        float2 grad = len_n > 1e-5 ? (n / len_n) / hs : float2(0.0, 1.0 / hs.y);
        distance = focus_a.z + (len_n - 1.0) / max(length(grad), 1e-4);
    } else if (mode > 1.5) {
        // 2: Rounded UI rectangle (1.5:1 card aspect)
        float2 hs = float2(max(focus_a.z * 1.5, 1e-3), max(focus_a.z, 1e-3));
        float cr = min(hs.x, hs.y) * 0.22;
        distance = focus_a.z + rounded_box(local_d, hs, cr);
    } else if (mode > 0.5) {
        // 1: Linear tilt-shift band
        distance = abs(local_d.y);
    } else {
        // 0: Classic radial circle
        distance = length(d);
    }
    float feather = max(focus_a.w * 1.35, 1e-3);
    float clear = 1.0 - smootherstep01((distance - focus_a.z) / feather);
    return clear * bounds_clear;
}

// The canvas under the camera, for the focus effect's blur.
float4 ps_base(VertexOut v) : SV_Target {
    float2 p;
    bool front;
    return base_color(v.uv, p, front);
}

// Each clear region protects against its own shade immediately. Against the
// other shades it opens and closes at the clip's transition progress.
float spotlight_dimming(float2 p, bool front, float focus_clear, out float shared_clear) {
    shared_clear = focus_clear * focus_b.w;
    float coverage[16];
    float2 per_pixel = window.zw / screen.zw;
    float on_screen = front ? saturate(0.5 - rounded_box(p - (screen.xy + screen.zw * 0.5), screen.zw * 0.5, misc.x)) : 0;
    float2 plane = crop.xy + window.xy + (p - screen.xy) * per_pixel;
    [unroll] for (int i = 0; i < 16; i++) {
        coverage[i] = 0;
        if (i < (int)region.w && redaction_params[i].x == 4) {
            float4 r = redactions[i];
            float d = redaction_sdf(plane - (r.xy + r.zw * 0.5), r.zw * 0.5, redaction_params[i].w) / max(per_pixel.x, 1e-6);
            coverage[i] = saturate(0.5 - d) * on_screen;
            shared_clear = max(shared_clear, coverage[i] * redaction_params[i].z);
        }
    }
    float dimming = 0;
    [unroll] for (int j = 0; j < 16; j++) {
        if (j < (int)region.w && redaction_params[j].x == 4) {
            float outside = 1 - max(coverage[j], shared_clear);
            dimming = max(dimming, redaction_params[j].y * outside);
        }
    }
    return dimming;
}

// The canvas under the camera and stickers, with the focus effect and the
// spotlights (which act on the whole picture, as macOS draws them).
float4 canvas_color(float2 uv) {
    float2 p;
    bool front;
    float4 color = base_color(uv, p, front);
    float focus_clear = focus_c.z > 0 ? focus_mask(p, front) : 0;
    float shared_clear;
    float spot_dim = spotlight_dimming(p, front, focus_clear, shared_clear);
    float focus_dim = focus_c.x * focus_b.w * (1.0 - max(focus_clear, shared_clear));
    if (focus_c.z > 0) {
        float outside = 1.0 - focus_clear;
        float blur_mix = focus_b.w * smootherstep01(saturate(outside * 1.15));
        if (focus_c.y > 0 && blur_mix > 1e-4) {
            // Soft 5-tap disk sample of the Gaussian buffer prevents double-image ghosting
            // across the transition zone and produces smooth optical bokeh falloff.
            float2 spread = output.zw * (1.25 + 2.25 * blur_mix);
            float3 blurred = focus_blurred.SampleLevel(linear_clamp, uv, 0).rgb * 0.4;
            blurred += focus_blurred.SampleLevel(linear_clamp, uv + float2( spread.x,  spread.y), 0).rgb * 0.15;
            blurred += focus_blurred.SampleLevel(linear_clamp, uv + float2(-spread.x,  spread.y), 0).rgb * 0.15;
            blurred += focus_blurred.SampleLevel(linear_clamp, uv + float2( spread.x, -spread.y), 0).rgb * 0.15;
            blurred += focus_blurred.SampleLevel(linear_clamp, uv + float2(-spread.x, -spread.y), 0).rgb * 0.15;
            float3 lin_sharp = srgb_to_linear(max(color.rgb, 0.0));
            float3 lin_blur = srgb_to_linear(max(blurred, 0.0));
            color.rgb = linear_to_srgb(lerp(lin_sharp, lin_blur, blur_mix));
        }
        color.rgb *= (1.0 - focus_dim);
    }
    // Only attenuate further if a spotlight requires a darker result at this pixel.
    if (spot_dim > focus_dim) color.rgb *= (1.0 - spot_dim) / max(1.0 - focus_dim, 1e-4);
    return color;
}

// The canvas under the camera, for the blur behind stickers.
float4 ps_precamera(VertexOut v) : SV_Target {
    return canvas_color(v.uv);
}

// The camera layer alone (premultiplied), for its blur behind stickers.
float4 ps_camera(VertexOut v) : SV_Target {
    return camera_layer(v.uv * output.xy);
}

// Pass 4: the whole frame.
float4 ps_composite(VertexOut v) : SV_Target {
    float4 color = backdrop.z > 0 ? backdrop_blurred.SampleLevel(linear_clamp, v.uv, 0) : canvas_color(v.uv);
    float2 out_p = v.uv * output.xy;
    if (camera_params.z > 0) {
        float4 c = (backdrop.w > 0 ? camera_blurred.SampleLevel(linear_clamp, v.uv, 0) : camera_layer(out_p)) * (1 - backdrop.y);
        color = c + color * (1 - c.a);
    }
    color.rgb *= 1 - saturate(backdrop_tone.x);
    return color;
}

// Stickers (and subtitles) over the finished frame, eight per pass, each
// turned about its centre; blended premultiplied over what is there.
float4 ps_sprites(VertexOut v) : SV_Target {
    float2 p = v.uv * output.xy;
    float4 color = 0;
    [unroll] for (int i = 0; i < 8; i++) {
        if (i < (int)extra.w) {
            float2 d = p - sprites[i].xy;
            float2 local = float2(d.x * sprite_params[i].x + d.y * sprite_params[i].y, -d.x * sprite_params[i].y + d.y * sprite_params[i].x);
            float2 uv = local / sprites[i].zw + 0.5;
            if (sprite_shadow[i].z != 0) {
                uv = local * sprite_shadow[i].zw / sprites[i].zw + 0.5;
                // A styled card (macOS): the picture in a rounded rectangle,
                // a border ring outside it, over a blurred rounded shadow;
                // all turned and faded together.
                float2 half_size = sprites[i].zw * 0.5;
                float radius = min(sprite_style[i].x, min(half_size.x, half_size.y));
                float border = sprite_style[i].y;
                float inner = rounded_box(local, half_size, radius);
                float4 card = sprite_images[i].SampleLevel(linear_border, uv, 0) * saturate(0.5 - inner);
                if (border > 0) {
                    float ring = saturate(0.5 - rounded_box(local, half_size + border, radius + border)) * saturate(inner + 0.5);
                    float4 b = float4(sprite_border[i].rgb, 1) * sprite_border[i].a * ring;
                    card = card + b * (1 - card.a);
                }
                if (sprite_style[i].z > 0) {
                    float s = sprite_style[i].z * rounded_box_shadow(local - sprite_shadow[i].xy, half_size, radius, sprite_style[i].w);
                    card = card + float4(0, 0, 0, s) * (1 - card.a);
                }
                card *= sprite_params[i].z;
                color = card + color * (1 - card.a);
            } else if (all(uv > -0.01) && all(uv < 1.01)) {
                // Complementary half-open clips never double-blend translucent pixels.
                float side = sprite_params[i].w;
                bool visible = side == 0 || ((p.x < sprite_style[i].x) == (side > 0));
                float4 c = sprite_images[i].SampleLevel(linear_border, uv, 0) * sprite_params[i].z;
                if (!visible) c = 0;
                color = c + color * (1 - c.a);
            }
        }
    }
    return color;
}

// Passes 5 and 6: the composed frame as NV12 (BT.709 limited range).
float ps_luma(VertexOut v) : SV_Target {
    float3 c = composed.SampleLevel(linear_clamp, v.uv, 0).rgb;
    return (16.0 + 219.0 * dot(c, float3(0.2126, 0.7152, 0.0722))) / 255.0;
}

float2 ps_chroma(VertexOut v) : SV_Target {
    // Average of the 2x2 pixels this chroma sample covers.
    float3 c = composed.SampleLevel(linear_clamp, v.uv, 0).rgb;
    float y = dot(c, float3(0.2126, 0.7152, 0.0722));
    float cb = (c.b - y) / 1.8556;
    float cr = (c.r - y) / 1.5748;
    return (128.0 + 224.0 * float2(cb, cr)) / 255.0;
}
