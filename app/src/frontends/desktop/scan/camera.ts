/**
 * The camera on Linux: the desktop asks the person once (`org.freedesktop.portal.Camera`), PipeWire
 * delivers the pictures and GStreamer shows them. Works the same inside the Flatpak and needs no
 * permission in its manifest.
 *
 * macOS and Windows have none of the three, so {@link hasCamera} says no there and the scanner offers
 * photos only. Everything is loaded when it is needed: without GStreamer the app must still start.
 */

import type Gdk from '@girs/gdk-4.0';
import Gio from '@girs/gio-2.0';
import GLib from '@girs/glib-2.0';
import type GstNamespace from '@girs/gst-1.0';
import type { Pixels } from '@steuererklaerung/scan';

import { _ } from '../i18n.ts';

const PORTAL = 'org.freedesktop.portal.Desktop';
const PORTAL_PATH = '/org/freedesktop/portal/desktop';
const CAMERA = 'org.freedesktop.portal.Camera';
/** What a video may have at most: 4K. A larger mode only makes the picture jerk. */
const MOST_PIXELS = 3840 * 2160;
/** In nanoseconds, as GStreamer counts. */
const PHOTO_TIMEOUT = 5_000_000_000;

type Gst = typeof GstNamespace;

/** The one function of GstVideo that is used here; there are no types for it in this project. */
interface GstVideo {
    video_convert_sample(from: GstNamespace.Sample, to: GstNamespace.Caps, timeout: number): GstNamespace.Sample | null;
}

/** On a phone another app takes the photo. */
export interface CameraApp {
    /** One photo as a JPEG. Null when the person came back without one. */
    takePhoto(): Promise<Uint8Array | null>;
    /** One photo as pixels, no side longer than `longest`. */
    takePixels(longest: number): Promise<Pixels | null>;
}

/** Where there is one, it is used instead of {@link Camera}: a computer has none. */
export const cameraApp: CameraApp | null = null as CameraApp | null;

/** `STEUER_APP_CAMERA=<GStreamer source>` (dev/testing hook): a test picture instead of a camera. */
const testSource = (): string | undefined => process.env.STEUER_APP_CAMERA;

const portal = (): Gio.DBusConnection => Gio.bus_get_sync(Gio.BusType.SESSION, null);

export function hasCamera(): boolean {
    if (process.platform !== 'linux') return false;
    if (testSource()) return true;
    try {
        const args = new GLib.Variant('(ss)', [CAMERA, 'IsCameraPresent']);
        const [present] = portal()
            .call_sync(PORTAL, PORTAL_PATH, 'org.freedesktop.DBus.Properties', 'Get', args, null, 0, 1000, null)
            .recursiveUnpack() as [boolean];
        return present;
    } catch {
        return false;
    }
}

/** Ask for the camera. False when the person says no. */
function askPermission(): Promise<boolean> {
    const bus = portal();
    const token = `steuer${GLib.random_int()}`;
    const sender = (bus.get_unique_name() ?? '').slice(1).replace(/\./g, '_');
    const request = `${PORTAL_PATH}/request/${sender}/${token}`;
    return new Promise((resolve, reject) => {
        // Listen first: the answer can be there before the call returns.
        const id = bus.signal_subscribe(
            PORTAL,
            'org.freedesktop.portal.Request',
            'Response',
            request,
            null,
            Gio.DBusSignalFlags.NONE,
            (_bus, _sender, _path, _interface, _signal, result) => {
                bus.signal_unsubscribe(id);
                resolve((result.recursiveUnpack() as [number])[0] === 0);
            },
        );
        const args = new GLib.Variant('(a{sv})', [{ handle_token: new GLib.Variant('s', token) }]);
        bus.call(PORTAL, PORTAL_PATH, CAMERA, 'AccessCamera', args, null, 0, -1, null, (_bus, result) => {
            try {
                bus.call_finish(result);
            } catch (err) {
                bus.signal_unsubscribe(id);
                reject(err as Error);
            }
        });
    });
}

/** The connection to PipeWire on which only the cameras are visible. */
function pipeWire(): number {
    const args = new GLib.Variant('(a{sv})', [{}]);
    const [reply, files] = portal().call_with_unix_fd_list_sync(
        PORTAL,
        PORTAL_PATH,
        CAMERA,
        'OpenPipeWireRemote',
        args,
        null,
        0,
        -1,
        null,
        null,
    );
    const [index] = reply!.recursiveUnpack() as [number];
    return files!.get(index);
}

function camerasOf(gst: Gst): GstNamespace.Device[] {
    const provider = gst.DeviceProviderFactory.get_by_name('pipewiredeviceprovider');
    if (!provider) return [];
    const fd = pipeWire();
    provider.set_property('fd', fd);
    try {
        if (!provider.start()) return [];
        const devices = provider
            .get_devices()
            .filter((device) => device.has_classes('Video/Source') && !isInfrared(device));
        provider.stop();
        return devices;
    } finally {
        // GStreamer works on a copy of the connection.
        GLib.close(fd);
    }
}

/** The second sensor of many webcams, meant for face login: all its modes are grey. */
function isInfrared(device: GstNamespace.Device): boolean {
    const caps = device.get_caps();
    const modes = Array.from({ length: caps?.get_size() ?? 0 }, (_mode, i) => caps!.get_structure(i));
    const raw = modes.map((mode) => mode.get_string('format')).filter((format) => format && format !== 'DMA_DRM');
    return raw.length > 0 && raw.every((format) => format!.startsWith('GRAY'));
}

/** The mode with the most pixels: small print needs them, a smooth picture does not matter. */
function bestMode(gst: Gst, device: GstNamespace.Device): { caps: GstNamespace.Caps; jpeg: boolean } | null {
    const all = device.get_caps();
    let best: { width: number; height: number; jpeg: boolean } | null = null;
    for (let i = 0; i < (all?.get_size() ?? 0); i++) {
        const mode = all!.get_structure(i);
        const jpeg = mode.get_name() === 'image/jpeg';
        const [[hasWidth, width], [hasHeight, height]] = [mode.get_int('width'), mode.get_int('height')];
        if (!hasWidth || !hasHeight || width * height > MOST_PIXELS) continue;
        if (!jpeg && mode.get_name() !== 'video/x-raw') continue;
        const more = width * height - (best ? best.width * best.height : 0);
        // Uncompressed video of that size seldom fits through USB, so JPEG wins a tie.
        if (more > 0 || (more === 0 && jpeg)) best = { width, height, jpeg };
    }
    if (!best) return null;
    const { width, height, jpeg } = best;
    const caps = `${jpeg ? 'image/jpeg' : 'video/x-raw'}, width=${width}, height=${height}`;
    return { caps: gst.Caps.from_string(caps)!, jpeg };
}

function element(gst: Gst, name: string): GstNamespace.Element {
    const made = gst.ElementFactory.make(name, null);
    if (!made) throw new Error(_('This system lacks a part of GStreamer that the camera needs.'));
    return made;
}

export class Camera {
    /** The live picture, for a `Gtk.Picture`. */
    readonly paintable: Gdk.Paintable;
    private readonly pipeline: GstNamespace.Pipeline;
    private readonly sink: GstNamespace.Element;

    private constructor(
        private readonly gst: Gst,
        private readonly video: GstVideo,
        source: GstNamespace.Element[],
        /** The connection to PipeWire, closed with the camera. */
        private readonly fd: number | null,
        onError: (message: string) => void,
    ) {
        this.sink = element(gst, 'gtk4paintablesink');
        this.paintable = (this.sink as unknown as { paintable: Gdk.Paintable }).paintable;
        this.pipeline = gst.Pipeline.new(null);
        const chain = [...source, element(gst, 'videoconvert'), this.sink];
        for (const part of chain) this.pipeline.add(part);
        chain.slice(1).forEach((part, i) => {
            if (!chain[i].link(part)) throw new Error(_('The camera cannot be shown.'));
        });
        const bus = this.pipeline.get_bus();
        bus.add_signal_watch();
        bus.connect('message::error', (_bus, message) => onError(message.parse_error()[0]?.message ?? ''));
        this.pipeline.set_state(gst.State.PLAYING);
    }

    /** Open a camera, counted from 0 and starting over after the last. Null when the person refused. */
    static async open(
        index: number,
        onError: (message: string) => void,
    ): Promise<{ camera: Camera; count: number } | null> {
        const gst = (await import('gi://Gst?version=1.0')).default as unknown as Gst;
        const video = (await import('gi://GstVideo?version=1.0' as string)).default as GstVideo;
        gst.init([]);
        const test = testSource();
        if (test) {
            return {
                camera: new Camera(gst, video, [gst.parse_bin_from_description(test, true)], null, onError),
                count: 1,
            };
        }
        if (!(await askPermission())) return null;
        const devices = camerasOf(gst);
        if (devices.length === 0) throw new Error(_('No camera was found.'));
        const device = devices[index % devices.length];
        const input = device.create_element(null);
        if (!input) throw new Error(_('The camera cannot be shown.'));
        // Its own connection: the one of the search is closed by now.
        const fd = pipeWire();
        input.set_property('fd', fd);
        const source = [input];
        const mode = bestMode(gst, device);
        if (mode) {
            const filter = element(gst, 'capsfilter');
            filter.set_property('caps', mode.caps as never);
            source.push(filter);
            if (mode.jpeg) source.push(element(gst, 'jpegdec'));
        }
        return { camera: new Camera(gst, video, source, fd, onError), count: devices.length };
    }

    /** The picture that is shown now, as a JPEG. */
    takePhoto(): Uint8Array {
        const sample = this.sample;
        const jpeg = this.gst.Caps.from_string('image/jpeg')!;
        const photo = sample && this.video.video_convert_sample(sample, jpeg, PHOTO_TIMEOUT);
        const buffer = photo?.get_buffer();
        if (!buffer) throw new Error(_('The camera gave no picture yet. Try again.'));
        return Uint8Array.from(buffer.extract_dup(0, buffer.get_size()));
    }

    /** The picture that is shown now as pixels, no side longer than `longest`. Null before the first one. */
    frame(longest: number): Pixels | null {
        const sample = this.sample;
        const size = sample?.get_caps()?.get_structure(0);
        if (!sample || !size) return null;
        const [[, fullWidth], [, fullHeight]] = [size.get_int('width'), size.get_int('height')];
        const factor = Math.min(1, longest / Math.max(fullWidth, fullHeight));
        const [width, height] = [fullWidth, fullHeight].map((side) => Math.round(side * factor));
        const caps = this.gst.Caps.from_string(`video/x-raw, format=RGBA, width=${width}, height=${height}`)!;
        const buffer = this.video.video_convert_sample(sample, caps, PHOTO_TIMEOUT)?.get_buffer();
        if (!buffer) return null;
        return { width, height, data: Uint8ClampedArray.from(buffer.extract_dup(0, buffer.get_size())) };
    }

    private get sample(): GstNamespace.Sample | null {
        return (this.sink as unknown as { last_sample: GstNamespace.Sample | null }).last_sample;
    }

    /** Switch the camera off. */
    stop(): void {
        this.pipeline.get_bus().remove_signal_watch();
        this.pipeline.set_state(this.gst.State.NULL);
        if (this.fd !== null) GLib.close(this.fd);
    }
}
