-- CreateTable
CREATE TABLE "PaymentOrder" (
    "id" TEXT NOT NULL,
    "orderType" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "firstCents" INTEGER NOT NULL,
    "renewalCents" INTEGER,
    "description" TEXT NOT NULL,
    "billingEmail" TEXT NOT NULL,
    "context" JSONB NOT NULL,
    "stripeSubscriptionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAttempt" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "providerId" TEXT,
    "url" TEXT,
    "expired" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentReceipt" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "expectedCents" INTEGER NOT NULL,
    "receivedCents" INTEGER,
    "periodEnd" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "actionUrl" TEXT,
    "fulfilledAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentOrder_stripeSubscriptionId_key" ON "PaymentOrder"("stripeSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentOrder_orderType_orderId_key" ON "PaymentOrder"("orderType", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_providerId_key" ON "PaymentAttempt"("providerId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_orderId_number_key" ON "PaymentAttempt"("orderId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_providerId_key" ON "PaymentReceipt"("providerId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_orderId_periodKey_key" ON "PaymentReceipt"("orderId", "periodKey");

-- AddForeignKey
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PaymentOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PaymentOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
