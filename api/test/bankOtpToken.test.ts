import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';

const H = { 'x-demo-user': 'demo1' };

describe('[BANK2-OTP-BRUTE] sai OTP 5 lần huỷ phiên liên kết', () => {
  it('lần 1 đến 4: 400 kèm số lần còn lại; lần 5: 429 otp_locked; sau đó mã đúng cũng bị chặn; phiên mới vẫn liên kết được', async () => {
    const { app } = createApp({ cfg: loadConfig() });
    const start = async () => (await request(app).post('/api/banks/link/start').set(H).send({ bankCode: 'VCB', accountNumber: '0123456789', holderName: 'MINH ANH' }).expect(200)).body;
    const s = await start();
    const wrong = s.demoOtp === '000000' ? '111111' : '000000';
    const confirm = (pendingId: string, otp: string) => request(app).post('/api/banks/link/confirm').set(H).send({ pendingId, otp });
    for (let i = 1; i <= 4; i++) {
      const r = await confirm(s.pendingId, wrong).expect(400);
      expect(r.body.error.message).toContain(`Còn ${5 - i} lần`);
    }
    expect((await confirm(s.pendingId, wrong).expect(429)).body.error.code).toBe('otp_locked');
    expect((await confirm(s.pendingId, s.demoOtp).expect(429)).body.error.code).toBe('otp_locked');
    const s2 = await start();
    await confirm(s2.pendingId, s2.demoOtp).expect(201);
  });
});

describe('[alg=none] token giả trả 401, không 403', () => {
  it('alg=none, sai chữ ký, hết hạn: đều 401 unauthorized', async () => {
    const cfg = loadConfig();
    const { app } = createApp({ cfg });
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'u_demo1' })}.`;
    const badSig = jwt.sign({ sub: 'u_demo1' }, 'khoa-khac-khoa-khac-khoa-khac-1234');
    const expired = jwt.sign({ sub: 'u_demo1', exp: Math.floor(Date.now() / 1000) - 60 }, cfg.JWT_SECRET);
    for (const t of [none, badSig, expired]) {
      for (const [m, path] of [['get', '/api/dashboard'], ['post', '/api/me/password'], ['delete', '/api/me']] as const) {
        const r = await request(app)[m](path).set('Authorization', `Bearer ${t}`).send({});
        expect(r.status, `${m} ${path}`).toBe(401);
        expect(r.body.error.code).toBe('unauthorized');
      }
    }
  });
});
