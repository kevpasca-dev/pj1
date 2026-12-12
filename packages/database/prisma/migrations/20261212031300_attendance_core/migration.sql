-- AlterEnum
ALTER TYPE "AttendanceMethod" ADD VALUE 'QR_PHOTO';

-- AlterTable
ALTER TABLE "attendance_logs" ADD COLUMN     "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "kiosk_user_id" UUID,
ADD COLUMN     "note" VARCHAR(500),
ADD COLUMN     "work_date" DATE,
ADD COLUMN     "work_location_id" UUID;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "kiosk_location_id" UUID;

-- CreateIndex
CREATE INDEX "users_kiosk_location_id_idx" ON "users"("kiosk_location_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_kiosk_location_id_fkey" FOREIGN KEY ("kiosk_location_id") REFERENCES "work_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_work_location_id_fkey" FOREIGN KEY ("work_location_id") REFERENCES "work_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_kiosk_user_id_fkey" FOREIGN KEY ("kiosk_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
