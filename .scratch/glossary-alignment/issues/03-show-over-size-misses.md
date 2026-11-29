# 03: Show over-size misses on the plan

**What to do:** The planner works out a miss when a meal goes above the top of its recipe's meal size range (the over-size penalty, solver "serving cap"), but `server/freeze.py` drops these misses, so the penalty has no visible effect. Keep them and show them on the plan like other misses, worded with the glossary's terms (meal size range, over-size).

Status: ready-for-agent

- [ ] `freeze.py` keeps over-size misses, with what the plan needs to name the meal and recipe
- [ ] The plan's misses show them
- [ ] Server and web tests cover a plan with an over-size miss
