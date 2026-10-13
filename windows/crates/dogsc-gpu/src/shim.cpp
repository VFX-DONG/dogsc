// FFmpeg side of the GPU pipeline: decoding into D3D11 textures (on the GPU
// where it can, in software otherwise) and hardware encoding from D3D11
// textures, on a device owned by the caller.
// FFmpeg is loaded at run time (dg_load) from DogSC's media runtime, so the
// application starts without it; all FFmpeg structures stay on this side.

#include <windows.h>
#include <d3d11.h>
#include <stdio.h>
#include <string.h>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/dict.h>
#include <libavutil/hwcontext.h>
#include <libavutil/hwcontext_d3d11va.h>
#include <libavutil/opt.h>
#include <libavutil/pixdesc.h>
#include <libswscale/swscale.h>
}

// ---- Run-time binding -------------------------------------------------------
// Every FFmpeg function used below is called through a pointer resolved by
// dg_load; the macros keep the code reading like ordinary FFmpeg code.
#define DG_FUNCTIONS(X)                                                        \
    X(avutil, av_strerror) X(avutil, av_hwdevice_ctx_alloc)                    \
    X(avutil, av_hwdevice_ctx_init) X(avutil, av_buffer_unref)                 \
    X(avutil, av_buffer_ref) X(avutil, av_mallocz) X(avutil, av_free)          \
    X(avutil, av_frame_alloc) X(avutil, av_frame_free)                         \
    X(avutil, av_frame_unref) X(avutil, av_hwframe_ctx_alloc)                  \
    X(avutil, av_hwframe_ctx_init) X(avutil, av_hwframe_get_buffer)            \
    X(avutil, av_opt_set) X(avutil, av_dict_parse_string)                      \
    X(avutil, av_dict_free) X(avutil, av_rescale_q) X(avutil, avutil_version)  \
    X(avcodec, av_packet_alloc) X(avcodec, av_packet_free)                     \
    X(avcodec, av_packet_unref) X(avcodec, av_packet_rescale_ts)               \
    X(avcodec, avcodec_alloc_context3) X(avcodec, avcodec_parameters_to_context) \
    X(avcodec, avcodec_parameters_from_context) X(avcodec, avcodec_open2)      \
    X(avcodec, avcodec_free_context) X(avcodec, avcodec_receive_frame)         \
    X(avcodec, avcodec_send_packet) X(avcodec, avcodec_receive_packet)         \
    X(avcodec, avcodec_send_frame) X(avcodec, avcodec_flush_buffers)           \
    X(avcodec, avcodec_find_encoder_by_name) X(avcodec, avcodec_version)       \
    X(avformat, avformat_open_input) X(avformat, avformat_find_stream_info)    \
    X(avformat, av_find_best_stream) X(avformat, avformat_close_input)         \
    X(avformat, av_guess_frame_rate) X(avformat, av_read_frame)                \
    X(avformat, av_seek_frame) X(avformat, av_interleaved_write_frame)         \
    X(avformat, avio_closep) X(avformat, avio_open)                            \
    X(avformat, avformat_free_context) X(avformat, avformat_alloc_output_context2) \
    X(avformat, avformat_new_stream) X(avformat, avformat_write_header)        \
    X(avformat, av_write_trailer) X(avformat, avformat_version)              \
    X(avutil, av_pix_fmt_desc_get) X(avcodec, avcodec_get_hw_config)          \
    X(swscale, sws_getCachedContext) X(swscale, sws_scale)                     \
    X(swscale, sws_freeContext) X(swscale, swscale_version)

#define DG_POINTER(lib, name) static decltype(&::name) p_##name = nullptr;
DG_FUNCTIONS(DG_POINTER)

static bool loaded = false;

extern "C" int dg_load(const wchar_t *avutil, const wchar_t *avcodec, const wchar_t *avformat,
                       const wchar_t *swscale, char *error, int error_size) {
    if (loaded) return 1;
    // Dependencies (swresample…) are resolved from the same folder.
    const DWORD flags = LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS;
    HMODULE modules[4] = {LoadLibraryExW(avutil, nullptr, flags), LoadLibraryExW(avcodec, nullptr, flags),
                          LoadLibraryExW(avformat, nullptr, flags), LoadLibraryExW(swscale, nullptr, flags)};
    for (HMODULE m : modules)
        if (!m) { snprintf(error, error_size, "cannot load FFmpeg libraries (error %lu)", GetLastError()); return 0; }
    HMODULE avutil_module = modules[0], avcodec_module = modules[1], avformat_module = modules[2], swscale_module = modules[3];
#define DG_RESOLVE(lib, name)                                                                  \
    p_##name = reinterpret_cast<decltype(&::name)>(GetProcAddress(lib##_module, #name));       \
    if (!p_##name) { snprintf(error, error_size, "FFmpeg function %s is missing", #name); return 0; }
    DG_FUNCTIONS(DG_RESOLVE)
    // The structures below are laid out by these headers: the libraries must match.
    if (AV_VERSION_MAJOR(p_avutil_version()) != LIBAVUTIL_VERSION_MAJOR ||
        AV_VERSION_MAJOR(p_avcodec_version()) != LIBAVCODEC_VERSION_MAJOR ||
        AV_VERSION_MAJOR(p_avformat_version()) != LIBAVFORMAT_VERSION_MAJOR ||
        AV_VERSION_MAJOR(p_swscale_version()) != LIBSWSCALE_VERSION_MAJOR) {
        snprintf(error, error_size, "FFmpeg libraries are a different major version than DogSC was built for");
        return 0;
    }
    loaded = true;
    return 1;
}

#define av_strerror p_av_strerror
#define av_hwdevice_ctx_alloc p_av_hwdevice_ctx_alloc
#define av_hwdevice_ctx_init p_av_hwdevice_ctx_init
#define av_buffer_unref p_av_buffer_unref
#define av_buffer_ref p_av_buffer_ref
#define av_mallocz p_av_mallocz
#define av_free p_av_free
#define av_frame_alloc p_av_frame_alloc
#define av_frame_free p_av_frame_free
#define av_frame_unref p_av_frame_unref
#define av_hwframe_ctx_alloc p_av_hwframe_ctx_alloc
#define av_hwframe_ctx_init p_av_hwframe_ctx_init
#define av_hwframe_get_buffer p_av_hwframe_get_buffer
#define av_opt_set p_av_opt_set
#define av_dict_parse_string p_av_dict_parse_string
#define av_dict_free p_av_dict_free
#define av_rescale_q p_av_rescale_q
#define av_packet_alloc p_av_packet_alloc
#define av_packet_free p_av_packet_free
#define av_packet_unref p_av_packet_unref
#define av_packet_rescale_ts p_av_packet_rescale_ts
#define avcodec_alloc_context3 p_avcodec_alloc_context3
#define avcodec_parameters_to_context p_avcodec_parameters_to_context
#define avcodec_parameters_from_context p_avcodec_parameters_from_context
#define avcodec_open2 p_avcodec_open2
#define avcodec_free_context p_avcodec_free_context
#define avcodec_receive_frame p_avcodec_receive_frame
#define avcodec_send_packet p_avcodec_send_packet
#define avcodec_receive_packet p_avcodec_receive_packet
#define avcodec_send_frame p_avcodec_send_frame
#define avcodec_flush_buffers p_avcodec_flush_buffers
#define avcodec_find_encoder_by_name p_avcodec_find_encoder_by_name
#define avformat_open_input p_avformat_open_input
#define avformat_find_stream_info p_avformat_find_stream_info
#define av_find_best_stream p_av_find_best_stream
#define avformat_close_input p_avformat_close_input
#define av_guess_frame_rate p_av_guess_frame_rate
#define av_read_frame p_av_read_frame
#define av_seek_frame p_av_seek_frame
#define av_interleaved_write_frame p_av_interleaved_write_frame
#define avio_closep p_avio_closep
#define avio_open p_avio_open
#define avformat_free_context p_avformat_free_context
#define avformat_alloc_output_context2 p_avformat_alloc_output_context2
#define avformat_new_stream p_avformat_new_stream
#define avformat_write_header p_avformat_write_header
#define av_write_trailer p_av_write_trailer
#define av_pix_fmt_desc_get p_av_pix_fmt_desc_get
#define avcodec_get_hw_config p_avcodec_get_hw_config
#define sws_getCachedContext p_sws_getCachedContext
#define sws_scale p_sws_scale
#define sws_freeContext p_sws_freeContext

// ---- Shared helpers ---------------------------------------------------------
static void set_error(char *buffer, int size, const char *what, int code) {
    if (!buffer || size <= 0) return;
    char reason[128] = "";
    if (code < 0) av_strerror(code, reason, sizeof(reason));
    snprintf(buffer, size, "%s%s%s", what, reason[0] ? ": " : "", reason);
}

// A D3D11VA device context around the caller's device (shared, not copied).
static AVBufferRef *device_for(ID3D11Device *device, int *error) {
    AVBufferRef *ref = av_hwdevice_ctx_alloc(AV_HWDEVICE_TYPE_D3D11VA);
    if (!ref) { *error = AVERROR(ENOMEM); return nullptr; }
    AVHWDeviceContext *ctx = (AVHWDeviceContext *)ref->data;
    AVD3D11VADeviceContext *d3d = (AVD3D11VADeviceContext *)ctx->hwctx;
    device->AddRef();
    d3d->device = device;
    *error = av_hwdevice_ctx_init(ref);
    if (*error < 0) av_buffer_unref(&ref);
    return ref;
}

// ---- Decoder ----------------------------------------------------------------
struct Decoder {
    AVFormatContext *format;
    AVCodecContext *codec;
    AVBufferRef *device;
    AVPacket *packet;
    AVFrame *frame;
    int stream;
    int eof;
    // Software decoding (what the GPU's decoder cannot take: ProRes, DNxHR,
    // 4:4:4, 10-bit…): frames converted to NV12 and uploaded to `upload`.
    ID3D11Device *d3d;
    ID3D11DeviceContext *context;
    ID3D11Texture2D *upload;
    int upload_width, upload_height;
    struct SwsContext *sws;
    uint8_t *buffer;
};

static bool eight_bit_420(int format) {
    return format == AV_PIX_FMT_YUV420P || format == AV_PIX_FMT_YUVJ420P || format == AV_PIX_FMT_NV12;
}

// D3D11 frames when offered for 8-bit 4:2:0, otherwise the first software format.
static enum AVPixelFormat pick_d3d11(AVCodecContext *codec, const enum AVPixelFormat *formats) {
    if (eight_bit_420(codec->sw_pix_fmt))
        for (const enum AVPixelFormat *f = formats; *f != AV_PIX_FMT_NONE; f++)
            if (*f == AV_PIX_FMT_D3D11) return *f;
    for (const enum AVPixelFormat *f = formats; *f != AV_PIX_FMT_NONE; f++) {
        const AVPixFmtDescriptor *desc = av_pix_fmt_desc_get(*f);
        if (desc && !(desc->flags & AV_PIX_FMT_FLAG_HWACCEL)) return *f;
    }
    return AV_PIX_FMT_NONE;
}

// The software frame in `d->frame` as NV12 in `d->upload`.
static int upload_software(Decoder *d) {
    AVFrame *f = d->frame;
    int width = (f->width + 1) & ~1, height = (f->height + 1) & ~1;
    if (!d->upload || d->upload_width != width || d->upload_height != height) {
        if (d->upload) d->upload->Release();
        d->upload = nullptr;
        av_free(d->buffer);
        d->buffer = (uint8_t *)av_mallocz((size_t)width * height * 3 / 2);
        if (!d->buffer) return AVERROR(ENOMEM);
        D3D11_TEXTURE2D_DESC desc = {};
        desc.Width = width;
        desc.Height = height;
        desc.MipLevels = 1;
        desc.ArraySize = 1;
        desc.Format = DXGI_FORMAT_NV12;
        desc.SampleDesc.Count = 1;
        desc.Usage = D3D11_USAGE_DEFAULT;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
        if (FAILED(d->d3d->CreateTexture2D(&desc, nullptr, &d->upload))) return AVERROR_EXTERNAL;
        d->upload_width = width;
        d->upload_height = height;
    }
    d->sws = sws_getCachedContext(d->sws, f->width, f->height, (enum AVPixelFormat)f->format, width, height,
                                  AV_PIX_FMT_NV12, SWS_BILINEAR, nullptr, nullptr, nullptr);
    if (!d->sws) return AVERROR(EINVAL);
    uint8_t *planes[4] = {d->buffer, d->buffer + (size_t)width * height, nullptr, nullptr};
    int strides[4] = {width, width, 0, 0};
    sws_scale(d->sws, f->data, f->linesize, 0, f->height, planes, strides);
    // NV12 rows: the chroma plane follows the luma plane at the same pitch.
    d->context->UpdateSubresource(d->upload, 0, nullptr, d->buffer, width, 0);
    return 0;
}

extern "C" void dg_decoder_close(Decoder *d) {
    if (!d) return;
    av_frame_free(&d->frame);
    av_packet_free(&d->packet);
    avcodec_free_context(&d->codec);
    avformat_close_input(&d->format);
    av_buffer_unref(&d->device);
    sws_freeContext(d->sws);
    av_free(d->buffer);
    if (d->upload) d->upload->Release();
    if (d->context) d->context->Release();
    av_free(d);
}

extern "C" Decoder *dg_decoder_open(const char *path, ID3D11Device *device, int *width, int *height,
                                    double *fps, double *duration, int *colors, char *error, int error_size) {
    Decoder *d = (Decoder *)av_mallocz(sizeof(Decoder));
    int code = 0;
    const AVCodec *codec = nullptr;
    AVStream *stream;
    AVRational rate;
    bool hardware = false;
    if (!d) return nullptr;
    d->d3d = device;
    device->GetImmediateContext(&d->context);
    if ((code = avformat_open_input(&d->format, path, nullptr, nullptr)) < 0) { set_error(error, error_size, "open input", code); goto fail; }
    if ((code = avformat_find_stream_info(d->format, nullptr)) < 0) { set_error(error, error_size, "stream info", code); goto fail; }
    d->stream = av_find_best_stream(d->format, AVMEDIA_TYPE_VIDEO, -1, -1, &codec, 0);
    if (d->stream < 0 || !codec) { set_error(error, error_size, "no video stream", d->stream); goto fail; }
    stream = d->format->streams[d->stream];
    d->codec = avcodec_alloc_context3(codec);
    if (!d->codec || (code = avcodec_parameters_to_context(d->codec, stream->codecpar)) < 0) { set_error(error, error_size, "codec parameters", code); goto fail; }
    // The GPU decodes 8-bit 4:2:0 of the codecs it knows; the rest is decoded
    // in software, on every core.
    for (int i = 0;; i++) {
        const AVCodecHWConfig *config = avcodec_get_hw_config(codec, i);
        if (!config) break;
        if (config->device_type == AV_HWDEVICE_TYPE_D3D11VA && (config->methods & AV_CODEC_HW_CONFIG_METHOD_HW_DEVICE_CTX)) hardware = true;
    }
    if (stream->codecpar->format != AV_PIX_FMT_NONE && !eight_bit_420(stream->codecpar->format)) hardware = false;
    if (hardware) {
        d->device = device_for(device, &code);
        if (!d->device) { set_error(error, error_size, "D3D11VA device", code); goto fail; }
        d->codec->hw_device_ctx = av_buffer_ref(d->device);
        d->codec->get_format = pick_d3d11;
        // Hardware frames are recycled quickly; keep a few spare for the renderer.
        d->codec->extra_hw_frames = 4;
    } else {
        d->codec->thread_count = 0;
    }
    if ((code = avcodec_open2(d->codec, codec, nullptr)) < 0) { set_error(error, error_size, "open decoder", code); goto fail; }
    d->packet = av_packet_alloc();
    d->frame = av_frame_alloc();
    *width = d->codec->width;
    *height = d->codec->height;
    rate = av_guess_frame_rate(d->format, stream, nullptr);
    *fps = rate.num > 0 && rate.den > 0 ? av_q2d(rate) : 30.0;
    *duration = d->format->duration > 0 ? d->format->duration / (double)AV_TIME_BASE : 0.0;
    // Bit 0: BT.709 matrix (BT.601 otherwise, swscale's default for untagged
    // video); bit 1: full range.
    *colors = (stream->codecpar->color_space == AVCOL_SPC_BT709 ? 1 : 0) | (stream->codecpar->color_range == AVCOL_RANGE_JPEG ? 2 : 0);
    return d;
fail:
    dg_decoder_close(d);
    return nullptr;
}

// Next decoded frame: 1 with its texture/array index/time, 0 at the end, <0 on error.
// The frame stays valid until the next call.
extern "C" int dg_decoder_next(Decoder *d, ID3D11Texture2D **texture, int *index, double *seconds) {
    av_frame_unref(d->frame);
    for (;;) {
        int code = avcodec_receive_frame(d->codec, d->frame);
        if (code == 0) {
            if (d->frame->format == AV_PIX_FMT_D3D11) {
                *texture = (ID3D11Texture2D *)d->frame->data[0];
                *index = (int)(intptr_t)d->frame->data[1];
            } else {
                if ((code = upload_software(d)) < 0) return code;
                *texture = d->upload;
                *index = 0;
            }
            AVRational base = d->format->streams[d->stream]->time_base;
            int64_t pts = d->frame->best_effort_timestamp;
            *seconds = pts == AV_NOPTS_VALUE ? -1.0 : pts * av_q2d(base);
            return 1;
        }
        if (code == AVERROR_EOF) return 0;
        if (code != AVERROR(EAGAIN)) return code;
        if (d->eof) return 0;
        code = av_read_frame(d->format, d->packet);
        if (code == AVERROR_EOF) {
            d->eof = 1;
            avcodec_send_packet(d->codec, nullptr);
            continue;
        }
        if (code < 0) return code;
        if (d->packet->stream_index == d->stream) {
            code = avcodec_send_packet(d->codec, d->packet);
            av_packet_unref(d->packet);
            if (code < 0 && code != AVERROR(EAGAIN)) return code;
        } else {
            av_packet_unref(d->packet);
        }
    }
}

// Jump to the keyframe at or before `seconds`; frames then follow from there.
extern "C" int dg_decoder_seek(Decoder *d, double seconds) {
    AVRational base = d->format->streams[d->stream]->time_base;
    int64_t target = (int64_t)(seconds / av_q2d(base));
    int code = av_seek_frame(d->format, d->stream, target, AVSEEK_FLAG_BACKWARD);
    if (code < 0) return code;
    avcodec_flush_buffers(d->codec);
    av_frame_unref(d->frame);
    d->eof = 0;
    return 0;
}

// ---- Encoder ----------------------------------------------------------------
struct Encoder {
    AVFormatContext *format;
    AVCodecContext *codec;
    AVStream *stream;
    AVBufferRef *device;
    AVBufferRef *frames;
    AVFrame *frame;
    AVPacket *packet;
    int64_t next_pts;
    int header;
};

static int drain(Encoder *e) {
    for (;;) {
        int code = avcodec_receive_packet(e->codec, e->packet);
        if (code == AVERROR(EAGAIN) || code == AVERROR_EOF) return 0;
        if (code < 0) return code;
        // One frame each (time base 1/fps): fragments end on a known duration.
        if (e->packet->duration <= 0) e->packet->duration = 1;
        av_packet_rescale_ts(e->packet, e->codec->time_base, e->stream->time_base);
        e->packet->stream_index = e->stream->index;
        code = av_interleaved_write_frame(e->format, e->packet);
        if (code < 0) return code;
    }
}

extern "C" void dg_encoder_free(Encoder *e) {
    if (!e) return;
    av_frame_free(&e->frame);
    av_packet_free(&e->packet);
    avcodec_free_context(&e->codec);
    if (e->format) {
        if (e->format->pb) avio_closep(&e->format->pb);
        avformat_free_context(e->format);
    }
    av_buffer_unref(&e->frames);
    av_buffer_unref(&e->device);
    av_free(e);
}

// An MP4 writer encoding NV12 D3D11 frames with `codec_name` (h264_nvenc,
// h264_amf, h264_qsv…); `options` are encoder options as "key=value:key=value".
// `mux_options` ("key=value:…") go to the MP4 muxer, e.g. fragmented output
// for recordings that must survive a crash.
extern "C" Encoder *dg_encoder_open(const char *path, ID3D11Device *device, const char *codec_name,
                                    const char *options, const char *mux_options, int width, int height, int fps,
                                    char *error, int error_size) {
    Encoder *e = (Encoder *)av_mallocz(sizeof(Encoder));
    int code = 0;
    AVDictionary *dict = nullptr, *mux = nullptr;
    AVHWFramesContext *frames;
    const AVCodec *codec;
    if (!e) return nullptr;
    codec = avcodec_find_encoder_by_name(codec_name);
    if (!codec) { set_error(error, error_size, "encoder not found", 0); goto fail; }
    if ((code = avformat_alloc_output_context2(&e->format, nullptr, "mp4", path)) < 0) { set_error(error, error_size, "output", code); goto fail; }
    e->device = device_for(device, &code);
    if (!e->device) { set_error(error, error_size, "D3D11VA device", code); goto fail; }
    e->frames = av_hwframe_ctx_alloc(e->device);
    frames = (AVHWFramesContext *)e->frames->data;
    frames->format = AV_PIX_FMT_D3D11;
    frames->sw_format = AV_PIX_FMT_NV12;
    frames->width = width;
    frames->height = height;
    frames->initial_pool_size = 0;
    ((AVD3D11VAFramesContext *)frames->hwctx)->BindFlags = D3D11_BIND_RENDER_TARGET;
    if ((code = av_hwframe_ctx_init(e->frames)) < 0) { set_error(error, error_size, "encoder frames", code); goto fail; }
    e->codec = avcodec_alloc_context3(codec);
    e->codec->width = width;
    e->codec->height = height;
    e->codec->pix_fmt = AV_PIX_FMT_D3D11;
    e->codec->sw_pix_fmt = AV_PIX_FMT_NV12;
    e->codec->time_base = AVRational{1, fps};
    e->codec->framerate = AVRational{fps, 1};
    // As FFmpeg's command line encodes (the FFmpeg export): a keyframe every
    // 250 frames; more keyframes cost much size on detailed screen content.
    e->codec->gop_size = 250;
    e->codec->color_primaries = AVCOL_PRI_BT709;
    e->codec->color_trc = AVCOL_TRC_BT709;
    e->codec->colorspace = AVCOL_SPC_BT709;
    e->codec->color_range = AVCOL_RANGE_MPEG;
    e->codec->hw_frames_ctx = av_buffer_ref(e->frames);
    if (e->format->oformat->flags & AVFMT_GLOBALHEADER) e->codec->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
    if (options && *options && (code = av_dict_parse_string(&dict, options, "=", ":", 0)) < 0) { set_error(error, error_size, "encoder options", code); goto fail; }
    code = avcodec_open2(e->codec, codec, &dict);
    av_dict_free(&dict);
    if (code < 0) { set_error(error, error_size, "open encoder", code); goto fail; }
    e->stream = avformat_new_stream(e->format, nullptr);
    avcodec_parameters_from_context(e->stream->codecpar, e->codec);
    e->stream->time_base = e->codec->time_base;
    if ((code = avio_open(&e->format->pb, path, AVIO_FLAG_WRITE)) < 0) { set_error(error, error_size, "open file", code); goto fail; }
    if (mux_options && *mux_options && (code = av_dict_parse_string(&mux, mux_options, "=", ":", 0)) < 0) { set_error(error, error_size, "muxer options", code); goto fail; }
    code = avformat_write_header(e->format, &mux);
    av_dict_free(&mux);
    if (code < 0) { set_error(error, error_size, "write header", code); goto fail; }
    e->header = 1;
    e->frame = av_frame_alloc();
    e->packet = av_packet_alloc();
    return e;
fail:
    av_dict_free(&dict);
    av_dict_free(&mux);
    dg_encoder_free(e);
    return nullptr;
}

// A pooled NV12 texture to render the next frame into.
extern "C" int dg_encoder_frame(Encoder *e, ID3D11Texture2D **texture, int *index) {
    av_frame_unref(e->frame);
    int code = av_hwframe_get_buffer(e->frames, e->frame, 0);
    if (code < 0) return code;
    *texture = (ID3D11Texture2D *)e->frame->data[0];
    *index = (int)(intptr_t)e->frame->data[1];
    return 0;
}

// Encode the frame last obtained from dg_encoder_frame.
extern "C" int dg_encoder_submit(Encoder *e) {
    e->frame->pts = e->next_pts++;
    int code = avcodec_send_frame(e->codec, e->frame);
    av_frame_unref(e->frame);
    if (code < 0) return code;
    return drain(e);
}

// Flush, finish the file and free the encoder.
extern "C" int dg_encoder_finish(Encoder *e) {
    int code = avcodec_send_frame(e->codec, nullptr);
    if (code >= 0) code = drain(e);
    if (code >= 0 && e->header) code = av_write_trailer(e->format);
    dg_encoder_free(e);
    return code;
}
