# Write-up

**Approach.** I treated the examiner's feedback as the specification. Comparing ten graded recordings with it showed grades turn on routine and manner as much as chess: greeting children by name, rotating questions, warmth, homework and a proper close, the 8x8 background and a visible face. That became a seven-part weighted rubric. Code measures what it can (8x8 logo, camera-off tiles, face visibility, homework/recap/goodbye phrases, audio-complaint episodes). An AI judge answers a yes/no checklist with timestamps, and fixed code turns answers and measurements into Excellent/Good/Average/Weak plus "Quality issues detected".

**What worked.** Measuring only what matched the examiner: the face check singled out the "sit where there is light" class; homework detection matched every homework remark. Replacing 0–4 ratings with a checklist fixed the judge's habit of scoring every class 2–3, raising the share of examiner remarks reflected in the scores from about 70% to 86%. Seeking to keyframes made video scanning about 15× faster.

**What failed.** Pitch "energy", praise counts and talk ratio did not separate levels. The free open models read the same transcript differently between runs, so borderline classes flip. Free-tier quotas made each full evaluation take hours.

**Results** (final code, Groq gpt-oss-120b, leave-one-out, majority of 3 judge runs): 5 of 8 graded recordings exact, 6 of 8 within one level; all four Excellent and Good classes correct with no false quality flags; both quality-issue recordings flagged; 36 of 43 examiner remarks reflected (84%); 1.5–5 minutes per class. Both Weak classes were graded too high, and one Average class swings with the model's reading. Below my 6-of-8 target.

**Next step.** The app can switch to Claude, OpenAI or Gemini under Settings; a stronger, more consistent judge is the most likely fix for the remaining errors.
