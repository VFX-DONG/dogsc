// Screen recording on the GPU: a captured BGRA picture, cropped and fitted
// into the output, as the encoder's NV12 (BT.709 limited range, the same
// conversion as the export's, composite.hlsl), and a small preview copy.

cbuffer Params : register(b0) {
    float4 source_rect; // part of the source shown: x, y, w, h (source pixels)
    float4 target_rect; // where it goes in the output: x, y, w, h (output pixels); black around
    float4 sizes;       // source width, height; output width, height
};

Texture2D<float4> source : register(t0);
SamplerState linear_clamp : register(s0);

struct VertexOut {
    float4 position : SV_Position;
    float2 uv : TEXCOORD0;
};

VertexOut vs_full(uint id : SV_VertexID) {
    float2 uv = float2((id << 1) & 2, id & 2);
    VertexOut o;
    o.position = float4(uv * float2(2, -2) + float2(-1, 1), 0, 1);
    o.uv = uv;
    return o;
}

// The picture at output pixel position p (pixel centres at .5).
float3 picture(float2 p) {
    float2 t = (p - target_rect.xy) / target_rect.zw;
    if (any(t < 0) || any(t > 1)) return 0;
    float2 s = (source_rect.xy + t * source_rect.zw) / sizes.xy;
    return source.SampleLevel(linear_clamp, s, 0).rgb;
}

float ps_luma(VertexOut v) : SV_Target {
    float3 c = picture(v.position.xy);
    return (16.0 + 219.0 * dot(c, float3(0.2126, 0.7152, 0.0722))) / 255.0;
}

float2 ps_chroma(VertexOut v) : SV_Target {
    // Average of the 2x2 output pixels this chroma sample covers.
    float2 p = (v.position.xy - 0.5) * 2;
    float3 c = (picture(p + float2(0.5, 0.5)) + picture(p + float2(1.5, 0.5)) + picture(p + float2(0.5, 1.5)) + picture(p + float2(1.5, 1.5))) / 4;
    float y = dot(c, float3(0.2126, 0.7152, 0.0722));
    float cb = (c.b - y) / 1.8556;
    float cr = (c.r - y) / 1.5748;
    return (128.0 + 224.0 * float2(cb, cr)) / 255.0;
}

// A smaller copy (the live preview): each output pixel averages a 4x4 grid
// of samples across its footprint on the source.
float4 ps_shrink(VertexOut v) : SV_Target {
    float2 step = 1.0 / sizes.zw; // one output pixel, in source uv
    float2 at = v.uv - step * 0.5;
    float3 sum = 0;
    [unroll] for (int y = 0; y < 4; y++) {
        [unroll] for (int x = 0; x < 4; x++) {
            sum += source.SampleLevel(linear_clamp, at + step * (float2(x, y) + 0.5) / 4, 0).rgb;
        }
    }
    return float4(sum / 16, 1);
}
