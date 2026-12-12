/*
  Warnings:

  - You are about to drop the column `embedding` on the `face_templates` table. All the data in the column will be lost.
  - You are about to drop the column `model_version` on the `face_templates` table. All the data in the column will be lost.
  - You are about to drop the column `reviewed_at` on the `face_templates` table. All the data in the column will be lost.
  - You are about to drop the column `reviewed_by` on the `face_templates` table. All the data in the column will be lost.
  - You are about to drop the column `source` on the `face_templates` table. All the data in the column will be lost.
  - You are about to drop the column `status` on the `face_templates` table. All the data in the column will be lost.
  - Added the required column `embedding_enc` to the `face_templates` table without a default value. This is not possible if the table is not empty.
  - Added the required column `enrollment_id` to the `face_templates` table without a default value. This is not possible if the table is not empty.
  - Added the required column `key_id` to the `face_templates` table without a default value. This is not possible if the table is not empty.

*/
-- Template lama berupa vektor polos (tanpa sesi enrollment) tidak bisa dikonversi ke format
-- terenkripsi: hapus dan kembalikan status wajah karyawan agar mendaftar ulang.
DELETE FROM "face_templates";
UPDATE "employees" SET "face_status" = 'NOT_ENROLLED' WHERE "face_status" <> 'NOT_ENROLLED';

-- CreateEnum
CREATE TYPE "FacePose" AS ENUM ('FRONT', 'LEFT', 'RIGHT');

-- DropIndex
DROP INDEX "face_templates_employee_id_status_idx";

-- AlterTable
ALTER TABLE "face_templates" DROP COLUMN "embedding",
DROP COLUMN "model_version",
DROP COLUMN "reviewed_at",
DROP COLUMN "reviewed_by",
DROP COLUMN "source",
DROP COLUMN "status",
ADD COLUMN     "embedding_enc" BYTEA NOT NULL,
ADD COLUMN     "enrollment_id" UUID NOT NULL,
ADD COLUMN     "key_id" VARCHAR(16) NOT NULL,
ADD COLUMN     "pose" "FacePose" NOT NULL DEFAULT 'FRONT';

-- CreateTable
CREATE TABLE "face_enrollments" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "status" "FaceStatus" NOT NULL DEFAULT 'PENDING',
    "source" "FaceTemplateSource" NOT NULL DEFAULT 'SELF',
    "model_version" VARCHAR(80) NOT NULL,
    "quality_score" REAL NOT NULL,
    "photo_count" SMALLINT NOT NULL,
    "duplicate_employee_id" UUID,
    "duplicate_score" REAL,
    "review_photo_key" VARCHAR(255),
    "reject_reason" VARCHAR(255),
    "created_by" UUID,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "face_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "face_enrollments_employee_id_status_idx" ON "face_enrollments"("employee_id", "status");

-- CreateIndex
CREATE INDEX "face_enrollments_status_created_at_idx" ON "face_enrollments"("status", "created_at");

-- CreateIndex
CREATE INDEX "face_templates_employee_id_idx" ON "face_templates"("employee_id");

-- CreateIndex
CREATE INDEX "face_templates_enrollment_id_idx" ON "face_templates"("enrollment_id");

-- AddForeignKey
ALTER TABLE "face_enrollments" ADD CONSTRAINT "face_enrollments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_enrollments" ADD CONSTRAINT "face_enrollments_duplicate_employee_id_fkey" FOREIGN KEY ("duplicate_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_enrollments" ADD CONSTRAINT "face_enrollments_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_enrollments" ADD CONSTRAINT "face_enrollments_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_templates" ADD CONSTRAINT "face_templates_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "face_enrollments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Skor kualitas selalu 0..1 (sama seperti face_templates_quality_check).
ALTER TABLE "face_enrollments"
  ADD CONSTRAINT "face_enrollments_quality_check" CHECK ("quality_score" BETWEEN 0 AND 1);
