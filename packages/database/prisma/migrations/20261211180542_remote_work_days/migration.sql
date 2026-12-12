-- CreateTable
CREATE TABLE "remote_work_days" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "reason" VARCHAR(255),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "remote_work_days_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "remote_work_days_date_idx" ON "remote_work_days"("date");

-- CreateIndex
CREATE UNIQUE INDEX "remote_work_days_employee_id_date_key" ON "remote_work_days"("employee_id", "date");

-- AddForeignKey
ALTER TABLE "remote_work_days" ADD CONSTRAINT "remote_work_days_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "remote_work_days" ADD CONSTRAINT "remote_work_days_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
