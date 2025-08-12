import crypto from "crypto";

type JwtHeader = { alg: "HS256"; typ: "JWT" };

export type JwtPayload = Record<string, unknown> & {
    iat: number;
    exp: number;
    sub?: string;
};

function base64url(input: Buffer | string): string {
    const base64 = (typeof input === "string" ? Buffer.from(input) : input).toString("base64");
    return base64.replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function hmacSHA256(data: string, secret: string): string {
    return base64url(crypto.createHmac("sha256", secret).update(data).digest());
}

function parseExpiry(exp: string): number {
    // Supports s, m, h, d, w (e.g., "900s", "15m", "12h", "7d", "2w") or numeric seconds
    const num = Number(exp);
    if (!Number.isNaN(num)) return num;
    const match = exp.match(/^(\d+)([smhdw])$/);
    if (!match) {
        console.warn(`Invalid JWT_EXPIRES_IN format: "${exp}". Defaulting to "1d"`);
        return 86400;
    }
    const value = parseInt(match[1], 10);
    const unit = match[2];
    const factor = unit === "s" ? 1 : unit === "m" ? 60 : unit === "h" ? 3600 : unit === "d" ? 86400 : 604800; // w = 7 days
    return value * factor;
}

export function signJwt(payload: Record<string, unknown>, secret: string, expiresIn: string | number): string {
    const header: JwtHeader = { alg: "HS256", typ: "JWT" };
    const iat = Math.floor(Date.now() / 1000);
    const expSec = typeof expiresIn === "number" ? expiresIn : parseExpiry(expiresIn);
    const fullPayload: JwtPayload = { ...(payload as any), iat, exp: iat + expSec };

    const encHeader = base64url(Buffer.from(JSON.stringify(header)));
    const encPayload = base64url(Buffer.from(JSON.stringify(fullPayload)));
    const signature = hmacSHA256(`${encHeader}.${encPayload}`, secret);
    return `${encHeader}.${encPayload}.${signature}`;
}

export function verifyJwt<T extends JwtPayload = JwtPayload>(token: string, secret: string): T {
    const parts = token.split(".");
    if (parts.length !== 3) throw new Error("Invalid token format");
    const [encHeader, encPayload, signature] = parts;
    const expected = hmacSHA256(`${encHeader}.${encPayload}`, secret);
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
        throw new Error("Invalid signature");
    }
    const payloadJson = Buffer.from(encPayload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString();
    const payload: T = JSON.parse(payloadJson);
    if (typeof payload.exp !== "number" || Math.floor(Date.now() / 1000) > payload.exp) {
        throw new Error("Token expired");
    }
    return payload;
}