import pool from "../config/database";
import logger from "../utils/logger";

export type ModuleAccess = "read" | "write" | "delete";

const ACCESS_COLUMN: Record<ModuleAccess, string> = {
  read: "can_read",
  write: "can_write",
  delete: "can_delete",
};

/**
 * Express middleware that allows the request only when one of the caller's roles
 * grants the given access on the module registered under `moduleUrl`
 * (modules.url, the same value the client checks via checkPermissions()).
 *
 * Must run after `userSession`, which has already validated `x-user-id`.
 */
export const requireModulePermission =
  (moduleUrl: string, access: ModuleAccess) =>
  async (req: any, res: any, next: any) => {
    const userId = req.headers["x-user-id"];
    const column = ACCESS_COLUMN[access];

    try {
      const result = await pool.query(
        `SELECT 1
         FROM user_roles ur
         JOIN role_permissions rp ON rp.role_id = ANY(ur.role_ids)
         JOIN modules m ON m.id = rp.module_id
         WHERE ur.user_id = $1 AND m.url = $2 AND rp.${column} = true
         LIMIT 1`,
        [userId, moduleUrl]
      );

      if (result.rows.length === 0) {
        logger.warn(
          `User ${userId} denied ${access} access to module ${moduleUrl}`
        );
        res.status(403).json({
          status: 403,
          message: `You do not have ${access} access to this module`,
        });
        return;
      }

      next();
    } catch (error) {
      logger.error(
        `Error checking ${access} permission on ${moduleUrl} for ${userId}: ${error}`
      );
      res.status(500).json({ message: "Internal server error" });
    }
  };
