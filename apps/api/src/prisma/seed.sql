
INSERT INTO "Queue"
  ("id", "slug", "name", "status", "createdAt", "updatedAt")
VALUES
  (
    gen_random_uuid(),
    'student-services',
    'Student Services',
    'OPEN',
    NOW(),
    NOW()
  ),
  (
    gen_random_uuid(),
    'library-help',
    'Library Help Desk',
    'OPEN',
    NOW(),
    NOW()
  )
ON CONFLICT ("slug") DO NOTHING;


SELECT "slug", "name", "status"
FROM "Queue";

SELECT
  "id",
  "queueId",
  "status",
  "createdAt"
FROM "Ticket"
ORDER BY "createdAt" DESC;