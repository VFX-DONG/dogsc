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
    float4 cursor_rect;   // cursor sprite on the plane: x, y, w, h
    float4 layers[16];    // video layers on the plane: x, y, w, h
    float4 layer_texels[16]; // texture size of each layer: w, h, 1/w, 1/h
    float4 layer_colors[16]; // per layer: BT.709 matrix (else BT.601), full range
    float4 blur;          // direction x, direction y (texels), sigma, radius (texels)
    float4 warp[3];       // output pixel -> pixel before the screen motion (homography rows)
    float4 extra;         // motion opacity, chrome shown, motion on, sprites in this batch
    float4 sprites[8];    // per sprite of the batch: centre x, y, width, height (output px)
    float4 sprite_params[8]; // per sprite: cos, sin of the clockwise rotation, opacity
    float4 focus_a;       // mask width, height (mask pixels), centre x, y (0..1 of the crop)
    float4 focus_b;       // radius, softness (mask pixels), cos, sin of the line angle
    float4 focus_c;       // amount, linear shape, eq contrast, eq brightness
    float4 focus_d;       // eq saturation, blurred plane ready, focus on
    float4 redactions[16]; // per redaction: rectangle on the plane x, y, w, h
    float4 redaction_params[16]; // style (1 black, 2 pixelate, 3 blur), opacity, grid columns, rows
    float4 region;        // the plane rectangle a region pass draws; redaction count
    float4 camera_rect;   // picture-in-picture camera: centre x, y, side, corner radius (output px)
    float4 camera_params; // opacity, mirrored, shown
    float4 camera_texels; // camera texture: w, h, 1/w, 1/h
    float4 camera_colors; // BT.709 matrix, full range
};

// Shader resource slots (see `slot` in lib.rs).
Texture2D<float> layer_luma[16] : register(t0);
Texture2D<float2> layer_chroma[16] : register(t16);
Texture2D<float4> cursor_sprite : register(t32); // premultiplied
Texture2D<float4> background : register(t33);
Texture2D<float> shadow_mask : register(t34);   // blurred screen alpha, half resolution
Texture2D<float> blur_source : register(t35);
Texture2D<float4> composed : register(t36);
Texture2D<float4> chrome : register(t37);       // premultiplied, screen-sized
Texture2D<float4> sprite_images[8] : register(t38); // premultiplied, one batch
Texture2D<float4> focus_blurred : register(t46); // the crop, blurred (premultiplied)
Texture2D<float4> blur_source4 : register(t47);
Texture2D<float4> redaction_blurred[16] : register(t48); // each redaction's rectangle, blurred
Texture2D<float4> scale_source : register(t64); // a finished frame, to scale
Texture2D<float> camera_luma : register(t65);
Texture2D<float2> camera_chroma : register(t66);
SamplerState linear_clamp : register(s0);
SamplerState linear_border : register(s1);      // transparent outside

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

// The camera picture-in-picture at output pixel p: the middle square of the
// camera picture (mirrored if asked) in a rounded square; premultiplied.
float4 camera_layer(float2 p) {
    float side = camera_rect.z;
    float d = rounded_box(p - camera_rect.xy, side * 0.5, camera_rect.w);
    float coverage = saturate(0.5 - d) * camera_params.x;
    if (coverage <= 0) return 0;
    float2 local = saturate((p - camera_rect.xy) / side + 0.5);
    if (camera_params.y > 0) local.x = 1 - local.x;
    float square = min(camera_texels.x, camera_texels.y);
    float2 uv = ((camera_texels.xy - square) * 0.5 + local * square) * camera_texels.zw;
    float3 c = sample_nv12(camera_luma, camera_chroma, camera_texels, camera_colors, uv, square / side);
    return float4(c, 1) * coverage;
}

// The video layers at a point of the plane, averaged over `plane_per_pixel`.
float4 layers_at(float2 plane, float2 plane_per_pixel) {
    float4 content = 0;
    int count = (int)misc.z;
    [unroll] for (int i = 0; i < 16; i++) {
        if (i < count) {
            float4 r = layers[i];
            if (all(plane >= r.xy) && all(plane <= r.xy + r.zw)) {
                float2 uv = (plane - r.xy) / r.zw;
                float2 footprint = plane_per_pixel * layer_texels[i].xy / r.zw;
                content = float4(sample_nv12(layer_luma[i], layer_chroma[i], layer_texels[i], layer_colors[i], uv, footprint), 1);
            }
        }
    }
    return content;
}

// Redactions over the video layers (under the cursor), as the FFmpeg export
// overlays each patch: black, pixelated (cell averages) or blurred.
float4 redact(float4 content, float2 plane) {
    [unroll] for (int i = 0; i < 16; i++) {
        if (i < (int)region.w) {
            float4 r = redactions[i];
            float4 q = redaction_params[i];
            if (all(plane >= r.xy) && all(plane < r.xy + r.zw)) {
                float2 local = (plane - r.xy) / r.zw;
                float4 patch = float4(0, 0, 0, content.a);
                if (q.x == 2) {
                    float2 cell = (floor(local * q.zw) + 0.5) / q.zw;
                    patch = layers_at(r.xy + cell * r.zw, r.zw / q.zw);
                } else if (q.x == 3) {
                    patch = redaction_blurred[i].SampleLevel(linear_clamp, local, 0);
                }
                content = lerp(content, patch, q.y);
            }
        }
    }
    return content;
}

// Video layers, redactions and cursor at a point of the plane: premultiplied colour, alpha.
float4 plane_content(float2 plane, float2 plane_per_pixel) {
    float4 content = redact(layers_at(plane, plane_per_pixel), plane);
    if (misc.w > 0 && all(plane >= cursor_rect.xy) && all(plane <= cursor_rect.xy + cursor_rect.zw)) {
        float4 c = cursor_sprite.SampleLevel(linear_clamp, (plane - cursor_rect.xy) / cursor_rect.zw, 0);
        content = c + content * (1 - c.a);
    }
    return content;
}

// FFmpeg's eq filter on the BT.601 limited-range YUV it converts to.
float3 eq(float3 c) {
    float y = (16 + 65.481 * c.r + 128.553 * c.g + 24.966 * c.b) / 255;
    float u = (128 - 37.797 * c.r - 74.203 * c.g + 112.0 * c.b) / 255;
    float v = (128 + 112.0 * c.r - 93.786 * c.g - 18.214 * c.b) / 255;
    y = saturate((y - 0.5) * focus_c.z + 0.5 + focus_c.w);
    u = (u - 0.5) * focus_d.x + 0.5;
    v = (v - 0.5) * focus_d.x + 0.5;
    float yy = (y * 255 - 16) / 219, cb = (u * 255 - 128) / 224, cr = (v * 255 - 128) / 224;
    return saturate(float3(yy + 1.402 * cr, yy - 0.344136 * cb - 0.714136 * cr, yy + 1.772 * cb));
}

// The focus effect at a point of the crop (0..1): the outside blurred and dimmed.
float4 focus(float4 content, float2 local) {
    float2 d = (local - focus_a.zw) * focus_a.xy;
    float distance = focus_c.y > 0 ? abs(d.x * focus_b.z + d.y * focus_b.w) : length(d);
    float t = saturate((distance - (focus_b.x - focus_b.y)) / focus_b.y);
    float m = t * t * (3 - 2 * t) * focus_c.x;
    if (m <= 0) return content;
    float4 blurred = focus_d.y > 0 ? focus_blurred.SampleLevel(linear_clamp, local, 0) : content;
    float3 straight = blurred.a > 0 ? blurred.rgb / blurred.a : 0;
    float3 sharp = content.a > 0 ? content.rgb / content.a : 0;
    return float4(lerp(sharp, eq(straight), m) * content.a, content.a);
}

// The screen layer at output pixel p: premultiplied colour and alpha.
// `stretch`: unmoved pixels per output pixel (above 1 where the motion shrinks).
float4 screen_layer(float2 p, float stretch) {
    float2 center = screen.xy + screen.zw * 0.5;
    float d = rounded_box(p - center, screen.zw * 0.5, misc.x) / stretch;
    float4 result = 0;
    // Border ring just outside the content, following the rounded corners.
    if (misc.y > 0 && d > -0.5) {
        float ring = saturate(misc.y / stretch + 0.5 - d) * saturate(d + 0.5);
        result = float4(border_color.rgb, 1) * border_color.a * ring;
    }
    float coverage = saturate(0.5 - d);
    if (coverage <= 0) return result;
    float2 local = (p - screen.xy) / screen.zw;
    float2 plane = crop.xy + window.xy + local * window.zw;
    float2 plane_per_pixel = window.zw / screen.zw * stretch;
    float4 content = plane_content(plane, plane_per_pixel);
    if (focus_d.z > 0) content = focus(content, (plane - crop.xy) / crop.zw);
    if (extra.y > 0) {
        float4 c = chrome.SampleLevel(linear_clamp, local, 0);
        content = c + content * (1 - c.a);
    }
    content *= coverage;
    return content + result * (1 - content.a);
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

// The crop of the plane at the focus plane's resolution, then blurred.
float4 ps_plane(VertexOut v) : SV_Target {
    return plane_content(crop.xy + v.uv * crop.zw, crop.zw * output.zw);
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

// Pass 4: the whole frame.
float4 ps_composite(VertexOut v) : SV_Target {
    float2 p = v.uv * output.xy;
    float3 color = background.SampleLevel(linear_clamp, v.uv, 0).rgb;
    float opacity = 1, stretch = 1;
    if (extra.z > 0) {
        // Where this pixel was before the motion, and how much it shrank there
        // (behind the viewer: nowhere, the screen is not drawn).
        float3 h = unwarp(p);
        float3 hx = unwarp(p + float2(1, 0)), hy = unwarp(p + float2(0, 1));
        float2 q = h.xy / h.z, dx = hx.xy / hx.z - q, dy = hy.xy / hy.z - q;
        stretch = max(sqrt(abs(dx.x * dy.y - dx.y * dy.x)), 1e-3);
        p = h.z > 1e-6 ? q : float2(-1e6, -1e6);
        opacity = extra.x;
    }
    // The screen layer: the screen over its shadow, then faded as a whole.
    float a = 0;
    if (shadow.w > 0) {
        a = shadow.z * shadow_mask.SampleLevel(linear_clamp, (p - shadow.xy) * output.zw, 0);
    }
    float4 s = screen_layer(p, stretch);
    float4 layer = float4(s.rgb, s.a + a * (1 - s.a)) * opacity;
    color = layer.rgb + color * (1 - layer.a);
    float2 out_p = v.uv * output.xy;
    if (camera_params.z > 0) {
        float4 c = camera_layer(out_p);
        color = c.rgb + color * (1 - c.a);
    }
    return float4(color, 1);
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
            if (all(uv > -0.01) && all(uv < 1.01)) {
                float4 c = sprite_images[i].SampleLevel(linear_border, uv, 0) * sprite_params[i].z;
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
