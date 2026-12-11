import express from "express";
import bodyParser from "body-parser";
import http from "http";
import session from 'express-session';
import { check, validationResult } from 'express-validator';
import pool from "./config/database";
import logger from "./utils/logger";

import connectPgSimple from "connect-pg-simple";
import { isAuthenticated } from './helpers/sessionValidator';

import authRoutes from './routes/authentication.routes';
import supportUserRoutes from "./routes/support-user.routes";
import dashboardRoutes from "./routes/dashboard.routes";
import moduleRoutes from './routes/modules.routes';
import channelsRoutes from './routes/channels.routes';
import ContentsRoutes from "./routes/contents.routes";
import UsersRoutes from "./routes/users.routes";
import FormsRoutes from "./routes/forms.routes";
import FormsConfigRoutes from "./routes/forms-config.routes";
import SystemSettingsRoutes from "./routes/systems-settings.routes";
import organisationsRoutes from "./routes/organisations.routes";
import auditLogsRoutes from "./routes/audit-logs.routes";
import clientRoutes from "./helpers/clientRoutes";
import { connectCassandra } from "./utils/cassandra";
import domainRoutes from "./routes/domains.routes";
import privateRoutes from "./routes/private.routes";
import rolesRouter from "./routes/roles.routes";
import proxyRoutes from "./routes/proxy.routes";
import analyticsRoutes from "./routes/analytics.routes";
import frameworkRoutes from "./routes/framework.routes";
import designationRoutes from "./routes/designation.routes";

import sessionsRoutes from "./routes/sessions.routes";
import competencyRoutes from "./routes/competency.routes";
import TopicsRoutes from "./routes/topics.routes";
import zohoRoutes from "./routes/zoho.routes";
import OrgStoreUploadRoutes from "./routes/org-store-upload.routes";
import { createOrgStoreUploadsTable } from "./controllers/org-store-upload.controller";
import PlaylistRoutes from "./routes/playlist.routes";
import AuroraRoutes from "./routes/aurora.routes";

const app = express();
// Trust the first proxy (nginx/load balancer) so req.ip returns the real client IP
// from the x-forwarded-for header set by the proxy
app.set('trust proxy', 1);
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

app.use(express.json());


const PgSession = connectPgSimple(session);
const pgPool = pool;
// let postgressPool;
// (async () => {
//   try {
//     postgressPool =  connectPostgres;
//     // Test the connection with your specific query
//     const result = await postgressPool.query('select * from org_hierarchy_v4');
//     console.log(result)
//     console.log('PostgreSQL connection successful, org_hierarchy_v4 table accessible');
//   } catch (error) {
//     console.error('Failed to connect to PostgreSQL or access org_hierarchy_v4 table:', error);
//   }
// })();

const store = new PgSession({ pool: pgPool, tableName: 'sessions' });

// Monkey-patch the set() method to also update token/user_id
const originalSet = store.set.bind(store);
store.set = (sid: any, sess: any, callback: (arg0: unknown) => void) => {
  originalSet(sid, sess, async (err: any) => {
    if (err) return callback?.(err);

    const token = sess.user.token || null;
    const userId = sess.user.id || null;

    try {
      await pgPool.query(
        'UPDATE sessions SET token = $1, user_id = $2 WHERE sid = $3',
        [token, userId, sid]
      );
      callback?.(null);
    } catch (dbErr) {
      console.error('Failed to sync token/userId:', dbErr);
      callback?.(dbErr);
    }
  });
};

app.use(
  session({
    store,
    secret: 'f4be817d-845f-4057-b72c-96f48896502f',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: false,
      secure: false, maxAge: 24 * 60 * 60 * 1000
    },
  })
);

// Ensure the sessions table has the required structure
const createSessionsTable = async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS sessions (
        sid varchar NOT NULL COLLATE "default" PRIMARY KEY,
        expire timestamp(6) NOT NULL,
        sess JSON NOT NULL,
        userId varchar
      );
    `);
    logger.info("✅ Sessions table is ready!");
  } catch (error) {
    logger.error(`❌ Error creating sessions table: ${error}`);
  }
};

app.use(function (req, res, next) {
  // Website you wish to allow to connect
  const origin = req.headers.referer || req.headers.origin;
  if (origin) {
    // Remove trailing slash from origin if present
    const normalizedOrigin = origin.replace(/\/$/, '');
    res.setHeader('Access-Control-Allow-Origin', normalizedOrigin);
  }
  // Request methods you wish to allow
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, PATCH, DELETE');

  // Request headers you wish to allow
  res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, x-authenticated-user-token, x-user-id, authorization, x-client-ip');

  // Set to true if you need the website to include cookies in the requests sent
  // to the API (e.g. in case you use sessions)
  res.setHeader('Access-Control-Allow-Credentials', 'true');

  // Pass to next layer of middleware
  next();
});

// app.use(morgan('combined', { stream: logger.stream }));


// 🚀 **Create users table if not exists**
const createTable = async () => {
  try {
    await pool.query(`
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                "userId" VARCHAR(50) UNIQUE NOT NULL,
                "userName" VARCHAR(100) UNIQUE NOT NULL,
                "firstName" VARCHAR(100) NOT NULL,
                "lastName" VARCHAR(100) NOT NULL,
                roles TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT now(),
                updated_at TIMESTAMP DEFAULT now()
            );
        `);
    logger.info("✅ Users table is ready!");
  } catch (error) {
    logger.error(`❌ Error creating table: ${error}`);
  }
};

// Register API routes FIRST (before client routes)
app.use('/api/auth', authRoutes);
app.use("/api/support-users", supportUserRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/analytics", analyticsRoutes); // Analytics uses same endpoints as dashboard
app.use("/api/modules", moduleRoutes);
app.use("/api/channels", channelsRoutes);
app.use("/api/contents", ContentsRoutes);
app.use("/api/users", UsersRoutes);
app.use("/api/forms", FormsRoutes);
app.use("/api/forms-config", FormsConfigRoutes);
app.use("/api/org", organisationsRoutes);
app.use("/api/domains", domainRoutes);
app.use("/api/private", privateRoutes);
app.use("/api/proxy", proxyRoutes);
app.use("/api/audit-logs", auditLogsRoutes);
app.use("/api/system/settings", SystemSettingsRoutes);
app.use("/api/roles", rolesRouter);
app.use("/api/framework", frameworkRoutes);
app.use("/api/designation", designationRoutes);
app.use("/api/competency", competencyRoutes);
app.use("/api/sessions", sessionsRoutes);
app.use("/api/topics", TopicsRoutes);
app.use("/api/zoho", zohoRoutes);
app.use("/api/org-store-upload", OrgStoreUploadRoutes);
app.use("/api/playlist", PlaylistRoutes);
app.use("/api/aurora", AuroraRoutes);

// Register client routes AFTER API routes (this includes the catch-all route)
clientRoutes(app, isAuthenticated);

const port = process.env.PORT || '5000';

// Set port
app.set('port', port);

const server = http.createServer(app);
// Node stops receiving a request after 5 minutes by default; a 500 MB org store
// upload on a slow connection needs longer.
server.requestTimeout = 30 * 60 * 1000;
const startServer = async () => {
  try {
    // Wait for database connections
    await createTable();
    await createSessionsTable();
    await createOrgStoreUploadsTable();
    await connectCassandra();

    // Start the server
    server.listen(port, () => {
      logger.info(`🚀 Server running on http://localhost:${port}`);
    });
  } catch (error) {
    logger.error(`❌ Failed to start server: ${error}`);
    process.exit(1); // Exit with error code
  }
};
startServer();

// Exposing an app
module.exports = app;