/** The camera reads the pairing code another device shows: as long as a real one, and held at an angle. */
import { describe, expect, it } from '@gjsify/unit';
import qrcode from 'qrcode';

import { blank, type Pixels } from '@steuererklaerung/scan';
import { readQrCode } from '@steuererklaerung/scan/qr';

const CODE = `gjsify-peer:1?app=eu.jumplink.Steuererklaerung&id=5e6p6pyc4sobot6fvrekgu3aby&fp=${'0a1b'.repeat(16)}&s=${'Zx9-'.repeat(8)}&n=Demo-PC&a=192.0.2.161%3A47655,198.51.100.1%3A47655`;

/** The code as a camera sees it: `angle` in radians, grey paper and grey ink, some of the room around it. */
function seen(text: string, angle: number): Pixels {
    const { data, size } = qrcode.create(text, { errorCorrectionLevel: 'M' }).modules;
    const out = blank(800, 600);
    const module = 440 / size;
    for (let y = 0; y < out.height; y++) {
        for (let x = 0; x < out.width; x++) {
            const [dx, dy] = [x - out.width / 2, y - out.height / 2];
            const column = Math.floor((dx * Math.cos(angle) + dy * Math.sin(angle)) / module + size / 2);
            const row = Math.floor((dy * Math.cos(angle) - dx * Math.sin(angle)) / module + size / 2);
            const inside = column >= 0 && row >= 0 && column < size && row < size;
            const at = (y * out.width + x) * 4;
            out.data.fill(inside && data[row * size + column] ? 60 : 200, at, at + 3);
            out.data[at + 3] = 255;
        }
    }
    return out;
}

export default async () => {
    await describe('reading a QR code', async () => {
        await it('reads a pairing code, also when the phone is held at an angle', () => {
            expect(readQrCode(seen(CODE, 0))).toBe(CODE);
            expect(readQrCode(seen(CODE, 0.2))).toBe(CODE);
        });

        await it('says nothing when there is no code in the picture', () => {
            expect(readQrCode(blank(320, 240))).toBeNull();
        });
    });
};
