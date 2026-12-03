-- Last successful sign in. Everyone who already has an account counts as a returning user.
ALTER TABLE "User" ADD COLUMN "lastLoginAt" TIMESTAMP(3);
UPDATE "User" SET "lastLoginAt" = "createdAt";
