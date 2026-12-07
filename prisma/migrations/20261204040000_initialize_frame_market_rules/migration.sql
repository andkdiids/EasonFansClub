-- Initial published market policy only; never overwrite an operator-created configuration.
-- This migration is shipped only with the validated application release.
INSERT INTO `FrameMarketRule` (`id`,`version`,`enabled`,`price30`,`price60`,`revenueBasisPoints`,`monthlyCapUnits`,`capEffectiveMonth`,`renewalHours`,`effectiveAt`,`createdById`,`createdAt`)
SELECT 'frame-market-default-v1',1,true,74,127,150,1874000,'2000-01',72,'2000-01-01 00:00:00.000','migration:20261204040000',CURRENT_TIMESTAMP(3)
WHERE NOT EXISTS (SELECT 1 FROM `FrameMarketRule`);
