-- Whether the person proved they own their email. Google accounts already did.
ALTER TABLE "User" ADD COLUMN "emailVerified" BOOLEAN NOT NULL DEFAULT false;
UPDATE "User" SET "emailVerified" = true WHERE "phone" LIKE 'google:%';
