import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { supabaseAdmin } from '../src/db/supabase.js';
import { closeMongo } from '../src/db/mongodb.js';
import { saveMediaUnified } from '../src/services/unifiedRouter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT_ADMIN_PASS = process.env.SEED_ROOT_ADMIN_PASSWORD;
const STUDENT_PASS = process.env.SEED_STUDENT_DEFAULT_PASSWORD;

if (!ROOT_ADMIN_PASS || !STUDENT_PASS) {
  console.error('Error: Set SEED_ROOT_ADMIN_PASSWORD and SEED_STUDENT_DEFAULT_PASSWORD in backend/.env before seeding.');
  process.exit(1);
}

async function findAuthUserByEmail(email) {
  const { data } = await supabaseAdmin.auth.admin.listUsers({ perPage: 200 });
  return data?.users?.find((u) => u.email?.toLowerCase() === email.toLowerCase()) || null;
}

async function seedRootAdmin() {
  const email = 'admin.surveillance@saveetha.ac.in';
  let user = await findAuthUserByEmail(email);

  if (!user) {
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: ROOT_ADMIN_PASS,
      email_confirm: true,
      app_metadata: { role: 'admin', login_id: '212224040141' },
      user_metadata: { full_name: 'Chief Surveillance Admin' },
    });
    if (error) throw error;
    user = data.user;
  }

  const { error: profErr } = await supabaseAdmin.from('profiles').upsert({
    id: user.id,
    role: 'admin',
    full_name: 'Chief Surveillance Admin',
    email,
    login_id: '212224040141',
    department: 'Deanery of Discipline & Campus Surveillance',
    institution: 'Saveetha Engineering College',
    avatar_url: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&q=80&w=300',
    must_change_password: false,
  });

  if (profErr) throw profErr;
  console.log(`Seeded Root Admin: 212224040141 (${user.id})`);
}

async function seedStudents() {
  const studentsPath = path.resolve(__dirname, '../../src/data/students.json');
  const students = JSON.parse(fs.readFileSync(studentsPath, 'utf8'));

  for (const stu of students) {
    const email = (stu.email || `${stu.registerNumber.toLowerCase()}@students.queuesense.internal`).toLowerCase();
    let user = await findAuthUserByEmail(email);

    if (!user) {
      const { data, error } = await supabaseAdmin.auth.admin.createUser({
        email,
        password: STUDENT_PASS,
        email_confirm: true,
        app_metadata: { role: 'student', register_number: stu.registerNumber },
        user_metadata: { full_name: stu.name },
      });
      if (error) {
        console.warn(`Skipping auth user for ${stu.registerNumber}: ${error.message}`);
        continue;
      }
      user = data.user;
    }

    const rawPhoto = stu.facePhoto || stu.avatar || null;
    const storedMedia = rawPhoto && rawPhoto.startsWith('data:image/')
      ? await saveMediaUnified({ ownerId: user.id, ownerType: 'student', dataUrl: rawPhoto })
      : rawPhoto;

    await supabaseAdmin.from('profiles').upsert({
      id: user.id,
      role: 'student',
      full_name: stu.name,
      email,
      avatar_url: storedMedia,
      login_id: stu.registerNumber,
      department: stu.department || stu.departmentId,
      must_change_password: true,
    });

    await supabaseAdmin.from('students').upsert({
      id: user.id,
      register_number: stu.registerNumber,
      username: (stu.username || stu.name.toLowerCase().replace(/[^a-z0-9]+/g, '.')).toLowerCase(),
      name: stu.name,
      department_id: stu.departmentId || 'DEPT_CS',
      email,
      phone: stu.phone || null,
      avatar_url: storedMedia,
      queue_score: stu.queueScore ?? 80,
      monthly_reward_points: stu.monthlyRewardPoints ?? 0,
      max_monthly_reward: stu.maxMonthlyReward ?? 50,
      weekly_deduction: stu.weeklyDeduction ?? 0,
      current_queue_status: stu.currentQueueStatus || 'Proper Queue',
      join_date: stu.joinDate || new Date().toISOString().split('T')[0],
    });

    if (storedMedia) {
      await supabaseAdmin.from('face_data').upsert({
        student_id: user.id,
        descriptor: [],
        photo_path: storedMedia,
      });
    }

    console.log(`Seeded Student: ${stu.registerNumber} (${stu.name})`);
  }
}

async function main() {
  await seedRootAdmin();
  await seedStudents();
  await closeMongo();
  console.log('Supabase seed completed.');
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
