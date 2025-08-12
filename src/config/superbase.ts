import dotenv from "dotenv";
import logger from "../utils/logger";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../types/database.types";

dotenv.config();

const SUPABASE_URL: string = process.env.SUPABASE_URL || "";
const SUPABASE_ANON_KEY: string = process.env.SUPABASE_ANON_KEY || "";

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    logger.error("Supabase URL or Anon Key is missing in environment variables.");
    throw new Error("Supabase configuration error.");
}

export const supabase: SupabaseClient<Database> = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY);

export type TypedSupabaseClient = SupabaseClient<Database>;

logger.info("Supabase client initialized.");

const SUPABASE_SERVICE_ROLE_KEY: string | undefined = process.env.SUPABASE_SERVICE_ROLE_KEY;
export const supabaseAdmin: SupabaseClient<Database> | undefined = SUPABASE_SERVICE_ROLE_KEY
    ? createClient<Database>(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    : undefined;