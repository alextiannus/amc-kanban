import {prisma} from '../prisma'
let ready:Promise<void>|undefined
export async function ensureMarketingLoopSchema(db:any=prisma){
 if(db===prisma&&ready)return ready
 const run=async()=>{await db.$transaction(async(tx:any)=>{
 await tx.$queryRawUnsafe("SELECT pg_advisory_xact_lock(hashtext('amc-marketing-loop-v1'))::text")
 await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS amc_marketing_channel(
 user_id text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,brand_id text NOT NULL REFERENCES "Brand"(id) ON DELETE CASCADE,
 conversation_id uuid NOT NULL,reminders boolean NOT NULL DEFAULT true,continuous_search boolean NOT NULL DEFAULT false,
 month text,snooze_until timestamptz,closed_topics text[] NOT NULL DEFAULT '{}',last_notice_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,brand_id))`)
 await tx.$executeRawUnsafe(`ALTER TABLE amc_marketing_channel ADD COLUMN IF NOT EXISTS next_check_at timestamptz NOT NULL DEFAULT now()`)
 await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS amc_marketing_issue(
 id text PRIMARY KEY,user_id text NOT NULL,brand_id text NOT NULL,topic text NOT NULL,revision text NOT NULL,
 state text NOT NULL DEFAULT 'open',question text NOT NULL,attempts integer NOT NULL DEFAULT 0,
 notified_at timestamptz,updated_at timestamptz NOT NULL DEFAULT now(),UNIQUE(user_id,brand_id,topic))`)
 await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS amc_marketing_message(
 id text PRIMARY KEY,user_id text NOT NULL,brand_id text NOT NULL,conversation_id uuid NOT NULL,
 text text NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`)
 await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS amc_marketing_message_channel ON amc_marketing_message(user_id,brand_id,conversation_id,created_at)`)
 await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS amc_marketing_operation(id text PRIMARY KEY,user_id text NOT NULL,brand_id text NOT NULL,input_hash text NOT NULL,state text NOT NULL,result jsonb,created_at timestamptz NOT NULL DEFAULT now())`)
 await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS amc_marketing_job(
 id text PRIMARY KEY,user_id text NOT NULL,brand_id text NOT NULL,month text NOT NULL,revision text NOT NULL,
 kind text NOT NULL,status text NOT NULL DEFAULT 'queued',content_job_id text,result jsonb,error text,
 lease_until timestamptz,next_at timestamptz NOT NULL DEFAULT now(),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now())`)
 await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS amc_marketing_job_due ON amc_marketing_job(next_at) WHERE status IN ('queued','awaiting_review','matching')`)
 })}
 const p=run();if(db===prisma){ready=p;p.catch(()=>{ready=undefined})}return p
}
