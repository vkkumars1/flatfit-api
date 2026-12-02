-- Each payment remembers whether it was made with Razorpay test keys or live keys.
-- Existing rows were all made with test keys.
ALTER TABLE "Payment" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'test';
