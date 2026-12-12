/*
  Warnings:

  - You are about to alter the column `note` on the `approvals` table. The data in that column could be lost. The data in that column will be cast from `Text` to `VarChar(500)`.
  - Added the required column `approver_type` to the `approvals` table without a default value. This is not possible if the table is not empty.
  - Added the required column `company_id` to the `approvals` table without a default value. This is not possible if the table is not empty.
  - Added the required column `employee_id` to the `approvals` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "approvals" ADD COLUMN     "acted_by_id" UUID,
ADD COLUMN     "approver_type" "ApproverType" NOT NULL,
ADD COLUMN     "company_id" UUID NOT NULL,
ADD COLUMN     "employee_id" UUID NOT NULL,
ADD COLUMN     "role_id" UUID,
ALTER COLUMN "note" SET DATA TYPE VARCHAR(500);

-- AlterTable
ALTER TABLE "attendance_corrections" ADD COLUMN     "cancelled_at" TIMESTAMPTZ(3),
ADD COLUMN     "decided_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "attendances" ADD COLUMN     "leave_request_id" UUID;

-- AlterTable
ALTER TABLE "leave_requests" ADD COLUMN     "cancel_reason" VARCHAR(500),
ADD COLUMN     "cancelled_at" TIMESTAMPTZ(3),
ADD COLUMN     "decided_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "overtime_requests" ADD COLUMN     "cancel_reason" VARCHAR(500),
ADD COLUMN     "cancelled_at" TIMESTAMPTZ(3),
ADD COLUMN     "decided_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "leave_balance_adjustments" (
    "id" UUID NOT NULL,
    "balance_id" UUID NOT NULL,
    "delta" DECIMAL(5,1) NOT NULL,
    "note" VARCHAR(500) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_balance_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leave_balance_adjustments_balance_id_idx" ON "leave_balance_adjustments"("balance_id");

-- CreateIndex
CREATE INDEX "approvals_role_id_company_id_status_idx" ON "approvals"("role_id", "company_id", "status");

-- CreateIndex
CREATE INDEX "approvals_employee_id_idx" ON "approvals"("employee_id");

-- CreateIndex
CREATE INDEX "attendances_leave_request_id_idx" ON "attendances"("leave_request_id");

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_leave_request_id_fkey" FOREIGN KEY ("leave_request_id") REFERENCES "leave_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance_adjustments" ADD CONSTRAINT "leave_balance_adjustments_balance_id_fkey" FOREIGN KEY ("balance_id") REFERENCES "leave_balances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance_adjustments" ADD CONSTRAINT "leave_balance_adjustments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_acted_by_id_fkey" FOREIGN KEY ("acted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
