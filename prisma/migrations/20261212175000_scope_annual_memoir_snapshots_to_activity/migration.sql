-- Historical reports remain unchanged, but a separate activity may generate its own snapshot.
-- The new index keeps the userId prefix required by the existing user foreign key.
ALTER TABLE `AnnualMemoirSnapshot`
  ADD UNIQUE INDEX `AnnualMemoirSnapshot_userId_year_activityId_key`(`userId`, `year`, `activityId`),
  DROP INDEX `AnnualMemoirSnapshot_userId_year_key`;
