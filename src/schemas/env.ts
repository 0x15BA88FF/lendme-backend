import Joi from "joi";

export const envSchema = Joi.object({
  PORT: Joi.number().integer().default(4000),
  SUPABASE_URL: Joi.string().uri().required(),
  SUPABASE_ANON_KEY: Joi.string().required(),
  SUPABASE_BUCKET: Joi.string().default("user-assets"),
  SUPABASE_SERVICE_ROLE_KEY: Joi.string().required(),
  PAYSTACK_SECRET_KEY: Joi.string().required(),
  FRONTEND_URL: Joi.string().uri().default("http://localhost:3000"),
  JWT_SECRET: Joi.string().min(16).required(),
  JWT_EXPIRES_IN: Joi.string().default("1w"),
}).unknown(true);