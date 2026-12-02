-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "code" SERIAL NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "tasks_code_key" ON "tasks"("code");

