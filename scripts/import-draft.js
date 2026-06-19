const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const db = new Database(path.join(__dirname, '../data/my_stock.db'));
const draftDir = path.join(__dirname, '../draft');

// ---- 0. 全量清空，draft 文件是唯一数据源 ----
db.exec(`
  DELETE FROM user_progress;
  DELETE FROM exercises;
  DELETE FROM chapters;
  DELETE FROM courses;
  DELETE FROM sqlite_sequence;   -- 重置所有自增 ID
`);
console.log('🧹 已清空旧数据，准备从 draft 重新导入...\n');

const insertCourse = db.prepare(`
  INSERT INTO courses (level, title, description, cover_image, sort_order)
  VALUES (@level, @title, @description, @cover_image, @sort_order)
`);
const insertChapter = db.prepare(`
  INSERT INTO chapters (course_id, title, markdown_content, media_list, chart_config, sort_order)
  VALUES (?, ?, ?, ?, ?, ?)
`);
const insertExercise = db.prepare(`
  INSERT INTO exercises (chapter_id, question, options, correct_answer, explanation, difficulty)
  VALUES (?, ?, ?, ?, ?, ?)
`);

// ---- 1. 扫描所有 course_lv{N}.json ----
const courseFiles = fs.readdirSync(draftDir)
  .filter(f => /^course_lv\d+\.json$/.test(f))
  .sort();

if (courseFiles.length === 0) {
  console.log('⚠️  未找到任何课程文件 (course_lv{N}.json)');
  db.close();
  process.exit(0);
}

courseFiles.forEach(courseFile => {
  // 从文件名提取 level 号：course_lv1.json → 1
  const levelMatch = courseFile.match(/course_lv(\d+)\.json$/);
  const level = parseInt(levelMatch[1]);

  // ---- 2. 读取并插入课程 ----
  const courseData = JSON.parse(fs.readFileSync(path.join(draftDir, courseFile), 'utf-8'));
  const { lastInsertRowid: courseId } = insertCourse.run(courseData);
  console.log(`\n📚 课程 "${courseData.title}" 已就绪 (ID: ${courseId}, Level: ${level})`);

  // ---- 3. 读取对应 lv{N}/ 目录下的章节 ----
  const chapterDir = path.join(draftDir, `lv${level}`);
  if (!fs.existsSync(chapterDir)) {
    console.log(`  ⚠️  章节目录 ${chapterDir} 不存在，已跳过`);
    return;
  }

  const files = fs.readdirSync(chapterDir)
    .filter(f => f.startsWith('chapter_') && f.endsWith('.md'))
    .sort();

  if (files.length === 0) {
    console.log(`  ⚠️  目录 lv${level}/ 下无章节文件`);
    return;
  }

  files.forEach((file, index) => {
    const raw = fs.readFileSync(path.join(chapterDir, file), 'utf-8');
    const parts = raw.split('---');

    const meta = JSON.parse(parts[1].trim());
    const markdownBody = parts.slice(2).join('---').trim();

    const chapResult = insertChapter.run(
      courseId,
      meta.chapter_title,
      markdownBody,
      JSON.stringify(meta.media_list || []),
      JSON.stringify(meta.chart_config || null),
      index + 1
    );
    const chapterId = chapResult.lastInsertRowid;

    if (meta.exercises && meta.exercises.length > 0) {
      meta.exercises.forEach(ex => {
        insertExercise.run(
          chapterId,
          ex.question,
          JSON.stringify(ex.options),
          ex.correct_answer,
          ex.explanation || '',
          ex.difficulty || 1
        );
      });
      console.log(`  ✅ 导入章节 "${meta.chapter_title}"（含 ${meta.exercises.length} 道习题）`);
    } else {
      console.log(`  ✅ 导入章节 "${meta.chapter_title}"（无习题）`);
    }
  });

  console.log(`  🎉 课程 Level ${level} 导入完成！共 ${files.length} 个章节`);
});

console.log(`\n🎉 全部课程导入完成！共处理 ${courseFiles.length} 门课程。`);
db.close();
