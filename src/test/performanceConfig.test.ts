import test from 'node:test';
import * as assert from 'node:assert/strict';
import { getProfile, FAST_PROFILE } from '../config/performanceConfig';

/**
 * No test previously existed for performanceConfig.ts at all (confirmed by search before
 * writing this) -- not for inferenceModel's env override, not for embeddingModel's, not for
 * anything. Added alongside planningModel's override (docs/engineering-log/
 * ALL_8_ISSUES_EVIDENCE_2026-09-06.md #6) rather than assuming coverage existed.
 *
 * This test runtime has no real `vscode` module, so getProfile()'s `require('vscode')` throws
 * and it falls back to `{...FAST_PROFILE}` unmodified by VS Code settings -- but the env-var
 * overrides are applied unconditionally after that fallback, which is exactly the path these
 * tests exercise. That mirrors how the MCP server and evaluation harnesses actually run
 * (headless, no vscode host), which is the scenario envOverride's own comment says it exists
 * for.
 */

function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
    const previous: Record<string, string | undefined> = {};
    for (const key of Object.keys(vars)) {
        previous[key] = process.env[key];
        if (vars[key] === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = vars[key];
        }
    }
    try {
        fn();
    } finally {
        for (const key of Object.keys(previous)) {
            if (previous[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = previous[key];
            }
        }
    }
}

test('getProfile with no env overrides returns FAST_PROFILE values (headless fallback)', () => {
    withEnv({ REPOGUIDE_INFERENCE_MODEL: undefined, REPOGUIDE_PLANNING_MODEL: undefined, REPOGUIDE_EMBEDDING_MODEL: undefined, REPOGUIDE_QA_GENERATION_MODEL: undefined }, () => {
        const profile = getProfile();
        assert.equal(profile.inferenceModel, FAST_PROFILE.inferenceModel);
        assert.equal(profile.planningModel, FAST_PROFILE.planningModel);
        assert.equal(profile.embeddingModel, FAST_PROFILE.embeddingModel);
        // qaGenerationModel has no profile-literal default (issue #7) -- it falls back to
        // planningModel, so with nothing configured the two must be equal.
        assert.equal(profile.qaGenerationModel, profile.planningModel);
    });
});

test('REPOGUIDE_INFERENCE_MODEL env override is honored', () => {
    withEnv({ REPOGUIDE_INFERENCE_MODEL: 'qwen2.5-coder:14b' }, () => {
        assert.equal(getProfile().inferenceModel, 'qwen2.5-coder:14b');
    });
});

test('REPOGUIDE_EMBEDDING_MODEL env override is honored', () => {
    withEnv({ REPOGUIDE_EMBEDDING_MODEL: 'mxbai-embed-large' }, () => {
        assert.equal(getProfile().embeddingModel, 'mxbai-embed-large');
    });
});

// The new coverage: planningModel previously had no override path at all (issue #6).
test('REPOGUIDE_PLANNING_MODEL env override is honored', () => {
    withEnv({ REPOGUIDE_PLANNING_MODEL: 'qwen2.5-coder:7b' }, () => {
        assert.equal(getProfile().planningModel, 'qwen2.5-coder:7b');
    });
});

test('a blank REPOGUIDE_PLANNING_MODEL is treated as unset, not as an empty model name', () => {
    withEnv({ REPOGUIDE_PLANNING_MODEL: '   ' }, () => {
        assert.equal(getProfile().planningModel, FAST_PROFILE.planningModel);
    });
});

test('setting all three overrides at once does not cross-contaminate the others', () => {
    withEnv({
        REPOGUIDE_INFERENCE_MODEL: 'model-a',
        REPOGUIDE_PLANNING_MODEL: 'model-b',
        REPOGUIDE_EMBEDDING_MODEL: 'model-c'
    }, () => {
        const profile = getProfile();
        assert.equal(profile.inferenceModel, 'model-a');
        assert.equal(profile.planningModel, 'model-b');
        assert.equal(profile.embeddingModel, 'model-c');
    });
});

// qaGenerationModel (issue #7): defaults to planningModel, not a hardcoded string and not
// inferenceModel -- ComprehensionQAGenerator's real contention fix depends on this resolving
// to the CPU-only planning-tier model, not the GPU-resident inference one, whenever the user
// hasn't explicitly asked for something else.
test('qaGenerationModel defaults to planningModel when unset', () => {
    withEnv({ REPOGUIDE_QA_GENERATION_MODEL: undefined, REPOGUIDE_PLANNING_MODEL: undefined }, () => {
        const profile = getProfile();
        assert.equal(profile.qaGenerationModel, profile.planningModel);
        assert.notEqual(profile.qaGenerationModel, profile.inferenceModel,
            'qaGenerationModel must not silently fall back to inferenceModel -- that was the original bug');
    });
});

test('qaGenerationModel tracks a planningModel override when qaGenerationModel itself is not set', () => {
    withEnv({ REPOGUIDE_QA_GENERATION_MODEL: undefined, REPOGUIDE_PLANNING_MODEL: 'custom-planning-model' }, () => {
        const profile = getProfile();
        assert.equal(profile.planningModel, 'custom-planning-model');
        assert.equal(profile.qaGenerationModel, 'custom-planning-model',
            'qaGenerationModel should follow planningModel\'s fully-resolved value (including its own env override), not a stale default');
    });
});

test('REPOGUIDE_QA_GENERATION_MODEL env override is honored and takes priority over the planningModel fallback', () => {
    withEnv({ REPOGUIDE_QA_GENERATION_MODEL: 'qwen2.5-coder:14b', REPOGUIDE_PLANNING_MODEL: 'qwen2.5-coder:3b' }, () => {
        const profile = getProfile();
        assert.equal(profile.qaGenerationModel, 'qwen2.5-coder:14b');
        assert.equal(profile.planningModel, 'qwen2.5-coder:3b', 'setting qaGenerationModel must not affect planningModel itself');
    });
});

test('a blank REPOGUIDE_QA_GENERATION_MODEL is treated as unset, falling back to planningModel', () => {
    withEnv({ REPOGUIDE_QA_GENERATION_MODEL: '   ', REPOGUIDE_PLANNING_MODEL: undefined }, () => {
        const profile = getProfile();
        assert.equal(profile.qaGenerationModel, profile.planningModel);
    });
});
