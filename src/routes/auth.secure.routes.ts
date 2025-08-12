import { Router, Request, Response } from "express";
import Joi from "joi";
import { supabase } from "../config/superbase";
import { hashPassword } from "../utils/crypto";
import { PinVerificationRequest, ChangePinRequest } from "../types/auth.types";
import { verifyPassword } from "../utils/crypto";

const router = Router();

const pinVerificationSchema = Joi.object<PinVerificationRequest>({
    pin: Joi.string().length(4).pattern(/^[0-9]+$/).required(),
});

const changePinSchema = Joi.object<ChangePinRequest>({
    current_pin: Joi.string().length(4).pattern(/^[0-9]+$/).required(),
    new_pin: Joi.string().length(4).pattern(/^[0-9]+$/).required(),
});

// Verify PIN for sensitive operations
router.post("/verify-pin", async (req: Request, res: Response) => {
    const { value, error } = pinVerificationSchema.validate(req.body);
    if (error) return res.status(400).json({ error: error.message });

    const { pin } = value;
    const userId = req.user?.id;

    if (!userId) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { data: user, error: dbError } = await supabase
        .from("users")
        .select("pin_hash")
        .eq("id", userId)
        .single();

    if (dbError || !user) {
        return res.status(404).json({ error: "User not found" });
    }

    if (!verifyPassword(pin, user.pin_hash)) {
        return res.status(400).json({ error: "Invalid PIN" });
    }

    return res.status(200).json({ message: "PIN verified successfully" });
});

// Change PIN
router.post("/change-pin", async (req: Request, res: Response) => {
    const { value, error } = changePinSchema.validate(req.body);
    if (error) return res.status(400).json({ error: error.message });

    const { current_pin, new_pin } = value;
    const userId = req.user?.id;

    if (!userId) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { data: user, error: dbError } = await supabase
        .from("users")
        .select("pin_hash")
        .eq("id", userId)
        .single();

    if (dbError || !user) {
        return res.status(404).json({ error: "User not found" });
    }

    if (!verifyPassword(current_pin, user.pin_hash)) {
        return res.status(400).json({ error: "Invalid current PIN" });
    }

    const new_pin_hash = hashPassword(new_pin);

    const { error: updateError } = await supabase
        .from("users")
        .update({ pin_hash: new_pin_hash })
        .eq("id", userId);

    if (updateError) {
        return res.status(500).json({ error: "Failed to update PIN" });
    }

    return res.status(200).json({ message: "PIN changed successfully" });
});

export default router;