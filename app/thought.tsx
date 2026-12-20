import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import {
  PaperCard,
  PrimaryButton,
  ScreenShell,
  SubpageBar,
} from '../src/components';
import {
  THOUGHT_FIELD_MAX_LENGTH,
  useAppStore,
  validateThoughtRecordInput,
  type ThoughtFieldKey,
} from '../src/state/useAppStore';
import { colors, typography } from '../src/theme/tokens';

export default function ThoughtScreen(): React.JSX.Element {
  const router = useRouter();

  const recentThoughts = useAppStore((s) => s.recentThoughts);
  const submitThoughtRecord = useAppStore((s) => s.submitThoughtRecord);
  const showToast = useAppStore((s) => s.showToast);

  const [fact, setFact] = useState('');
  const [feeling, setFeeling] = useState('');
  const [assumption, setAssumption] = useState('');
  const [actionableStep, setActionableStep] = useState('');
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<ThoughtFieldKey, string>>
  >({});
  const [submitting, setSubmitting] = useState(false);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/care' as Href);
    }
  };

  const clearFieldError = (field: ThoughtFieldKey) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const validation = validateThoughtRecordInput({
      fact,
      feeling,
      assumption,
      actionableStep,
    });

    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors);
      showToast(validation.message, 'warning');
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const saved = await submitThoughtRecord(validation.cleaned);
      // 仅在 Store 与数据库明确保存成功后才清空 4 个草稿输入框；失败时原样保留全部草稿
      if (saved) {
        setFact('');
        setFeeling('');
        setAssumption('');
        setActionableStep('');
        setFieldErrors({});
      }
    } catch {
      // 异常时同样保留全部 4 个草稿，错误提示已由 Store 统一呈现
    } finally {
      setSubmitting(false);
    }
  };

  const factLen = fact.trim().length;
  const feelingLen = feeling.trim().length;
  const assumptionLen = assumption.trim().length;
  const actionableStepLen = actionableStep.trim().length;

  const factOverLimit = factLen > THOUGHT_FIELD_MAX_LENGTH;
  const feelingOverLimit = feelingLen > THOUGHT_FIELD_MAX_LENGTH;
  const assumptionOverLimit = assumptionLen > THOUGHT_FIELD_MAX_LENGTH;
  const actionableStepOverLimit = actionableStepLen > THOUGHT_FIELD_MAX_LENGTH;

  const factErrorText =
    fieldErrors.fact ??
    (factOverLimit
      ? `「客观事实」最多 ${THOUGHT_FIELD_MAX_LENGTH} 字，当前 ${factLen} 字，请精简后再保存`
      : null);
  const feelingErrorText =
    fieldErrors.feeling ??
    (feelingOverLimit
      ? `「此刻感受」最多 ${THOUGHT_FIELD_MAX_LENGTH} 字，当前 ${feelingLen} 字，请精简后再保存`
      : null);
  const assumptionErrorText =
    fieldErrors.assumption ??
    (assumptionOverLimit
      ? `「我的猜测」最多 ${THOUGHT_FIELD_MAX_LENGTH} 字，当前 ${assumptionLen} 字，请精简后再保存`
      : null);
  const actionableStepErrorText =
    fieldErrors.actionableStep ??
    (actionableStepOverLimit
      ? `「可控下一步」最多 ${THOUGHT_FIELD_MAX_LENGTH} 字，当前 ${actionableStepLen} 字，请精简后再保存`
      : null);

  return (
    <ScreenShell maxWidthVariant="reading">
      <SubpageBar title="思维手账" onBack={handleBack} backLabel="返回" />

      <View style={styles.intro}>
        <Text style={styles.leadText}>如果再聊一次，你想怎么说？</Text>
        <Text style={styles.hint}>用四句话整理刚才的对话。手账保存在本机。</Text>
        <View style={styles.progress}>
          {[factLen, feelingLen, assumptionLen, actionableStepLen].map((count, i) => (
            <View key={i} style={[styles.step, count > 0 && count <= THOUGHT_FIELD_MAX_LENGTH && styles.filled]} />
          ))}
        </View>
      </View>

      {/* Step 1: 客观事实 */}
      <PaperCard style={styles.stepCard}>
        <View style={styles.stepHeader}>
          <View style={styles.stepIndex}>
            <Text style={styles.stepIndexText}>1</Text>
          </View>
          <View style={styles.stepCopy}>
            <View style={styles.stepTitleRow}>
              <Text style={styles.stepTitle}>客观事实</Text>
              <Text
                style={[
                  styles.charCounter,
                  factOverLimit && styles.charCounterOver,
                ]}
              >
                {factLen} / {THOUGHT_FIELD_MAX_LENGTH}
              </Text>
            </View>
            <Text style={styles.stepHint}>你们说了什么，做了什么？</Text>
          </View>
        </View>
        <TextInput
          accessibilityLabel="客观事实"
          editable={!submitting}
          value={fact}
          onChangeText={(text) => {
            setFact(text);
            clearFieldError('fact');
          }}
          placeholder="例如：发出去的消息两小时还没收到回复"
          placeholderTextColor={colors.text.muted}
          multiline
          textAlignVertical="top"
          style={[
            styles.inputBase,
            styles.textArea,
            Boolean(factErrorText) && styles.inputError,
          ]}
        />
        {factErrorText ? (
          <Text style={styles.fieldErrorText} accessibilityRole="alert">
            {factErrorText}
          </Text>
        ) : null}
      </PaperCard>

      {/* Step 2: 此刻感受 */}
      <PaperCard style={styles.stepCard}>
        <View style={styles.stepHeader}>
          <View style={styles.stepIndex}>
            <Text style={styles.stepIndexText}>2</Text>
          </View>
          <View style={styles.stepCopy}>
            <View style={styles.stepTitleRow}>
              <Text style={styles.stepTitle}>此刻感受</Text>
              <Text
                style={[
                  styles.charCounter,
                  feelingOverLimit && styles.charCounterOver,
                ]}
              >
                {feelingLen} / {THOUGHT_FIELD_MAX_LENGTH}
              </Text>
            </View>
            <Text style={styles.stepHint}>那一刻，你有什么感受？</Text>
          </View>
        </View>
        <TextInput
          accessibilityLabel="此刻感受"
          editable={!submitting}
          value={feeling}
          onChangeText={(text) => {
            setFeeling(text);
            clearFieldError('feeling');
          }}
          placeholder="例如：有点焦虑、隐约觉得被冷落"
          placeholderTextColor={colors.text.muted}
          style={[
            styles.inputBase,
            Boolean(feelingErrorText) && styles.inputError,
          ]}
        />
        {feelingErrorText ? (
          <Text style={styles.fieldErrorText} accessibilityRole="alert">
            {feelingErrorText}
          </Text>
        ) : null}
      </PaperCard>

      {/* Step 3: 我的猜测 */}
      <PaperCard style={styles.stepCard}>
        <View style={styles.stepHeader}>
          <View style={styles.stepIndex}>
            <Text style={styles.stepIndexText}>3</Text>
          </View>
          <View style={styles.stepCopy}>
            <View style={styles.stepTitleRow}>
              <Text style={styles.stepTitle}>我的猜测</Text>
              <Text
                style={[
                  styles.charCounter,
                  assumptionOverLimit && styles.charCounterOver,
                ]}
              >
                {assumptionLen} / {THOUGHT_FIELD_MAX_LENGTH}
              </Text>
            </View>
            <Text style={styles.stepHint}>还有什么可能的解释？</Text>
          </View>
        </View>
        <TextInput
          accessibilityLabel="我的猜测"
          editable={!submitting}
          value={assumption}
          onChangeText={(text) => {
            setAssumption(text);
            clearFieldError('assumption');
          }}
          placeholder="例如：我猜是不是刚才哪句话说得不太好"
          placeholderTextColor={colors.text.muted}
          style={[
            styles.inputBase,
            Boolean(assumptionErrorText) && styles.inputError,
          ]}
        />
        {assumptionErrorText ? (
          <Text style={styles.fieldErrorText} accessibilityRole="alert">
            {assumptionErrorText}
          </Text>
        ) : null}
      </PaperCard>

      {/* Step 4: 可控下一步 */}
      <PaperCard style={styles.stepCard}>
        <View style={styles.stepHeader}>
          <View style={styles.stepIndex}>
            <Text style={styles.stepIndexText}>4</Text>
          </View>
          <View style={styles.stepCopy}>
            <View style={styles.stepTitleRow}>
              <Text style={styles.stepTitle}>可控下一步</Text>
              <Text
                style={[
                  styles.charCounter,
                  actionableStepOverLimit && styles.charCounterOver,
                ]}
              >
                {actionableStepLen} / {THOUGHT_FIELD_MAX_LENGTH}
              </Text>
            </View>
            <Text style={styles.stepHint}>想为自己做点什么，或说一句什么？</Text>
          </View>
        </View>
        <TextInput
          accessibilityLabel="可控下一步"
          editable={!submitting}
          value={actionableStep}
          onChangeText={(text) => {
            setActionableStep(text);
            clearFieldError('actionableStep');
          }}
          placeholder="例如：先放下手机去洗个澡，不追发消息"
          placeholderTextColor={colors.text.muted}
          style={[
            styles.inputBase,
            Boolean(actionableStepErrorText) && styles.inputError,
          ]}
        />
        {actionableStepErrorText ? (
          <Text style={styles.fieldErrorText} accessibilityRole="alert">
            {actionableStepErrorText}
          </Text>
        ) : null}
      </PaperCard>

      <PrimaryButton
        label="保存这篇手账"
        loading={submitting}
        onPress={() => void handleSubmit()}
        style={styles.submitBtn}
      />

      {/* 最近的手账时间线 */}
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>最近的手账</Text>
        <Text style={styles.sectionMeta}>{recentThoughts.length} 条</Text>
      </View>

      {recentThoughts.length === 0 ? (
        <PaperCard variant="subtle">
          <Text style={styles.emptyText}>
            保存后，可以在这里回看自己当时的想法。
          </Text>
        </PaperCard>
      ) : (
        <View style={styles.timelineList}>
          {recentThoughts.map((record) => (
            <PaperCard key={record.id} style={styles.timelineCard}>
              <Text style={styles.timelineDate}>{record.date}</Text>
              <Text style={styles.timelineRow}>
                <Text style={styles.timelineKey}>事实　</Text>
                {record.fact}
              </Text>
              <Text style={styles.timelineRow}>
                <Text style={styles.timelineKey}>感受　</Text>
                {record.feeling}
              </Text>
              <Text style={styles.timelineRow}>
                <Text style={styles.timelineKey}>猜测　</Text>
                {record.assumption}
              </Text>
              <Text style={[styles.timelineRow, styles.timelineActionRow]}>
                <Text style={styles.timelineKey}>行动　</Text>
                {record.actionableStep}
              </Text>
            </PaperCard>
          ))}
        </View>
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  intro: { backgroundColor: '#E3F1E8', padding: 16, borderRadius: 21, marginBottom: 14, gap: 5 },
  leadText: { color: '#144636', fontSize: 17, lineHeight: 24, fontWeight: '700' },
  hint: { color: '#366455', fontSize: 13, lineHeight: 20 },
  progress: { flexDirection: 'row', gap: 6, marginTop: 7 },
  step: { height: 4, flex: 1, borderRadius: 3, backgroundColor: '#C0DED1' },
  filled: { backgroundColor: '#12644D' },
  stepCard: {
    marginBottom: 12,
    gap: 10,
  },
  stepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepIndex: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: colors.brand.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepIndexText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.brand.primaryDeep,
  },
  stepCopy: {
    flex: 1,
    gap: 2,
  },
  stepTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  stepTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.text.primary,
  },
  charCounter: {
    fontSize: 11.5,
    color: colors.text.muted,
    fontVariant: ['tabular-nums'],
  },
  charCounterOver: {
    color: colors.status.danger,
    fontWeight: '700',
  },
  stepHint: {
    fontSize: 12,
    color: colors.text.secondary,
  },
  inputBase: {
    minHeight: 44,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 21,
    color: colors.text.primary,
  },
  inputError: {
    borderColor: colors.status.danger,
    backgroundColor: '#FFF7F5',
  },
  fieldErrorText: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.status.danger,
  },
  textArea: {
    minHeight: 78,
  },
  submitBtn: {
    marginTop: 6,
    backgroundColor: '#16654E',
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 26,
    marginBottom: 12,
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontFamily: typography.fontFamily.serif,
    fontSize: 17,
    fontWeight: '600',
    color: colors.text.primary,
  },
  sectionMeta: {
    fontSize: 12.5,
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
  emptyText: {
    fontSize: 13.5,
    lineHeight: 21,
    color: colors.text.secondary,
  },
  timelineList: {
    gap: 10,
  },
  timelineCard: {
    gap: 6,
  },
  timelineDate: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
    marginBottom: 2,
  },
  timelineRow: {
    fontSize: 13.5,
    lineHeight: 21,
    color: colors.text.primary,
  },
  timelineKey: {
    color: colors.text.secondary,
    fontWeight: '500',
  },
  timelineActionRow: {
    color: '#2D7050',
  },
});
