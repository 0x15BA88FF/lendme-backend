export type RegisterRequest = {
    email: string;
    phone: string;
    password: string;
    full_name: string;
    pin: string;
};

export type OtpChannel = "email";

export type OtpSendRequest = {
    channel: OtpChannel;
    destination: string;
};

export type OtpVerifyRequest = {
    channel: OtpChannel;
    destination: string;
    code: string;
};

export type LoginRequest =
    | { email: string; password: string; phone?: never }
    | { phone: string; password: string; email?: never };

export type PinVerificationRequest = {
    pin: string;
};

export type ChangePinRequest = {
    current_pin: string;
    new_pin: string;
};