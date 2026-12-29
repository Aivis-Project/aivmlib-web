import { describe, expect, it } from 'vitest';

import Aivmlib, { StyleBertVITS2HyperParametersSchema } from '@/index';
import { onnx } from '@/onnx-protobuf/onnx';


/**
 * テスト用の最小 Safetensors File とテンソルデータのバイト列を生成する。
 */
function buildMinimalSafetensorsFile(
    name = 'minimal.aivm',
    tensorValues: number[] = [1.0, -2.5, 3.25],
): { file: File, tensorBytes: Uint8Array } {
    const tensorBytes = new Uint8Array(new Float32Array(tensorValues).buffer);
    const header = {
        dummy: {
            dtype: 'F32',
            shape: [tensorValues.length],
            data_offsets: [0, tensorBytes.byteLength],
        },
    };
    const headerBytes = new TextEncoder().encode(JSON.stringify(header));
    const headerSizeBuf = new ArrayBuffer(8);
    new DataView(headerSizeBuf).setBigUint64(0, BigInt(headerBytes.byteLength), true);

    const payload = new Uint8Array(8 + headerBytes.byteLength + tensorBytes.byteLength);
    payload.set(new Uint8Array(headerSizeBuf), 0);
    payload.set(headerBytes, 8);
    payload.set(tensorBytes, 8 + headerBytes.byteLength);
    return { file: new File([payload], name), tensorBytes };
}

/**
 * Safetensors File からヘッダ直後のテンソルデータのバイト列を取り出す。
 */
async function extractSafetensorsTensorBody(file: File): Promise<Uint8Array> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const headerSize = Number(new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true));
    return bytes.slice(8 + headerSize);
}

/**
 * テスト用の最小 ONNX File を生成する。
 */
function buildMinimalOnnxFile(name = 'minimal.aivmx', extraProps?: Record<string, string>): File {
    const metadataProps = extraProps
        ? Object.entries(extraProps).map(([key, value]) => ({ key, value }))
        : [];
    const modelProto = onnx.ModelProto.create({
        irVersion: 14,
        opsetImport: [{ domain: '', version: 17 }],
        metadataProps,
        configuration: [{ name: 'default_device', numDevices: 1 }],
        graph: {
            name: 'minimal_graph',
            node: [{
                opType: 'Identity',
                input: ['x'],
                output: ['y'],
                metadataProps: [{ key: 'node_note', value: 'keep_me' }],
            }],
        },
    });
    const encoded = onnx.ModelProto.encode(modelProto).finish();
    return new File([new Uint8Array(encoded)], name);
}

/**
 * テスト用の Style-Bert-VITS2 ハイパーパラメータオブジェクトを返す。
 */
function sampleHyperParameters(options?: {
    extraFields?: boolean,
    useJpExtra?: boolean,
    spk2id?: Record<string, number>,
    style2id?: Record<string, number>,
}): Record<string, unknown> {
    const useJpExtra = options?.useJpExtra ?? true;
    const spk2id = options?.spk2id ?? { TestSpeaker: 0 };
    const style2id = options?.style2id ?? { Neutral: 0, Happy: 1 };
    const base: Record<string, unknown> = {
        model_name: 'TestSpeaker',
        version: useJpExtra ? '2.7.0-JP-Extra' : '2.4.1',
        train: {
            batch_size: 2,
        },
        data: {
            use_jp_extra: useJpExtra,
            n_speakers: Object.keys(spk2id).length,
            spk2id,
            num_styles: Object.keys(style2id).length,
            style2id,
        },
        model: {
            gin_channels: 512,
            use_cumulative_duration_rounding: true,
            slm: {
                sr: 16000,
            },
        },
    };
    if (options?.extraFields) {
        base.future_top_key = 'keep_top';
        (base.train as Record<string, unknown>).future_train_flag = true;
        (base.data as Record<string, unknown>).future_data_key = 123;
        (base.model as Record<string, unknown>).future_model_option = { nested: [1, 2] };
        ((base.model as Record<string, unknown>).slm as Record<string, unknown>).future_slm_key = 'keep_slm';
    }
    return base;
}

describe('aivmlib-web', () => {
    it('全階層の未知ハイパーパラメータを保持し、既知フィールドの型違いは拒否する', () => {
        const payload = sampleHyperParameters({ extraFields: true });
        const parsed = StyleBertVITS2HyperParametersSchema.parse(payload) as Record<string, unknown>;

        expect(parsed.future_top_key).toBe('keep_top');
        expect((parsed.train as Record<string, unknown>).future_train_flag).toBe(true);
        expect((parsed.data as Record<string, unknown>).future_data_key).toBe(123);
        expect((parsed.model as Record<string, unknown>).use_cumulative_duration_rounding).toBe(true);
        expect((parsed.model as Record<string, unknown>).future_model_option).toEqual({ nested: [1, 2] });
        expect(((parsed.model as Record<string, unknown>).slm as Record<string, unknown>).future_slm_key).toBe('keep_slm');

        expect(() => {
            StyleBertVITS2HyperParametersSchema.parse({
                ...payload,
                model: { gin_channels: 'not_an_int' },
            });
        }).toThrow();
    });

    it('AIVM (Safetensors) への書き込み・読み込み往復でメタデータ・テンソルデータ・未知ハイパラを保持する', async () => {
        const hpFile = new File([JSON.stringify(sampleHyperParameters({ extraFields: true }))], 'config.json');
        const styleVecPayload = new TextEncoder().encode('dummy-style-vectors-payload');
        const styleVecFile = new File([styleVecPayload], 'style_vectors.npy');

        const metadata = await Aivmlib.generateAivmMetadata('Style-Bert-VITS2 (JP-Extra)', hpFile, styleVecFile);
        expect(metadata.manifest.name).toBe('TestSpeaker');
        expect(metadata.manifest.speakers[0].supported_languages).toEqual(['ja']);
        expect(metadata.manifest.speakers[0].styles[0].name).toBe('ノーマル');
        expect(metadata.manifest.speakers[0].styles[1].name).toBe('Happy');

        const { file: baseFile, tensorBytes } = buildMinimalSafetensorsFile();
        const writtenFile = await Aivmlib.writeAivmMetadata(baseFile, metadata);
        const restored = await Aivmlib.readAivmMetadata(writtenFile);

        expect(restored.manifest.model_format).toBe('Safetensors');
        expect(restored.manifest.name).toBe('TestSpeaker');
        expect(restored.style_vectors).toEqual(styleVecPayload);
        expect(await extractSafetensorsTensorBody(writtenFile)).toEqual(tensorBytes);
        const hp = restored.hyper_parameters as unknown as Record<string, unknown>;
        expect(hp.future_top_key).toBe('keep_top');
        expect((hp.model as Record<string, unknown>).use_cumulative_duration_rounding).toBe(true);
        expect((hp.model as Record<string, unknown>).future_model_option).toEqual({ nested: [1, 2] });
        expect(((hp.model as Record<string, unknown>).slm as Record<string, unknown>).future_slm_key).toBe('keep_slm');
    });

    it('AIVMX (ONNX) への書き込み・読み込み往復で ONNX グラフと未知ハイパラを保持する', async () => {
        const hpFile = new File([JSON.stringify(sampleHyperParameters({ extraFields: true }))], 'config.json');
        const styleVecPayload = new TextEncoder().encode('dummy-style-vectors-payload');
        const styleVecFile = new File([styleVecPayload], 'style_vectors.npy');

        const metadata = await Aivmlib.generateAivmMetadata('Style-Bert-VITS2 (JP-Extra)', hpFile, styleVecFile);
        const writtenFile = await Aivmlib.writeAivmxMetadata(buildMinimalOnnxFile(), metadata);
        const restored = await Aivmlib.readAivmxMetadata(writtenFile);

        expect(restored.manifest.model_format).toBe('ONNX');
        expect(restored.style_vectors).toEqual(styleVecPayload);
        const hp = restored.hyper_parameters as unknown as Record<string, unknown>;
        expect((hp.model as Record<string, unknown>).use_cumulative_duration_rounding).toBe(true);
        expect((hp.model as Record<string, unknown>).future_model_option).toEqual({ nested: [1, 2] });

        const decoded = onnx.ModelProto.decode(new Uint8Array(await writtenFile.arrayBuffer()));
        expect(decoded.graph?.node?.map((node) => node.opType)).toEqual(['Identity']);
        expect(decoded.configuration?.[0]?.name).toBe('default_device');
        expect(decoded.graph?.node?.[0]?.metadataProps?.[0]).toMatchObject({ key: 'node_note', value: 'keep_me' });
    });

    it('非 JP-Extra モデルでは 3 言語が設定され、既存「ノーマル」がある場合は Neutral を変換しない', async () => {
        const hp = sampleHyperParameters({
            useJpExtra: false,
            style2id: { Neutral: 0, ノーマル: 1 },
        });
        const metadata = await Aivmlib.generateAivmMetadata(
            'Style-Bert-VITS2',
            new File([JSON.stringify(hp)], 'config.json'),
            new File([new TextEncoder().encode('v1')], 'style_vectors.npy'),
        );

        expect(metadata.manifest.model_architecture).toBe('Style-Bert-VITS2');
        expect(metadata.manifest.speakers[0].supported_languages).toEqual(['ja', 'en-US', 'zh-CN']);
        expect(metadata.manifest.speakers[0].styles.map((style) => style.name)).toEqual(['Neutral', 'ノーマル']);
    });

    it('applyAivmManifestToHyperParameters() で複数話者・複数スタイルのリネームが ID 対応を保って反映される', async () => {
        const hp = sampleHyperParameters({
            spk2id: { SpeakerA: 0, SpeakerB: 2 },
            style2id: { Neutral: 0, Calm: 3 },
        });
        const metadata = await Aivmlib.generateAivmMetadata(
            'Style-Bert-VITS2 (JP-Extra)',
            new File([JSON.stringify(hp)], 'config.json'),
            new File([new TextEncoder().encode('v1')], 'style_vectors.npy'),
        );

        metadata.manifest.name = 'RenamedModel';
        metadata.manifest.speakers[0].name = '話者A改';
        metadata.manifest.speakers[1].name = '話者B改';
        for (const speaker of metadata.manifest.speakers) {
            speaker.styles[0].name = '通常';
            speaker.styles[1].name = '落ち着き';
        }

        Aivmlib.applyAivmManifestToHyperParameters(metadata);

        expect(metadata.hyper_parameters.model_name).toBe('RenamedModel');
        expect(metadata.hyper_parameters.data.n_speakers).toBe(2);
        expect(metadata.hyper_parameters.data.spk2id).toEqual({ 話者A改: 0, 話者B改: 2 });
        expect(metadata.hyper_parameters.data.num_styles).toBe(2);
        expect(metadata.hyper_parameters.data.style2id).toEqual({ 通常: 0, 落ち着き: 3 });
    });

    it('updateAivmMetadata() で話者・スタイル追加削除と対応言語変更が反映され、既存話者の UUID と名前が維持される', async () => {
        const initialHp = sampleHyperParameters({
            useJpExtra: true,
            spk2id: { SpeakerA: 0, SpeakerB: 1 },
            style2id: { Neutral: 0, Happy: 1 },
        });
        const initialMeta = await Aivmlib.generateAivmMetadata(
            'Style-Bert-VITS2 (JP-Extra)',
            new File([JSON.stringify(initialHp)], 'config.json'),
            new File([new TextEncoder().encode('v1')], 'style_vectors.npy'),
        );
        initialMeta.manifest.speakers[0].name = 'カスタム話者A';
        const originalUuid = initialMeta.manifest.speakers[0].uuid;

        const updatedHp = sampleHyperParameters({
            useJpExtra: false,
            spk2id: { SpeakerA: 0, SpeakerC: 2 },
            style2id: { Neutral: 0, Calm: 2 },
        });
        const { updated_metadata: updatedMeta, warnings } = await Aivmlib.updateAivmMetadata(
            initialMeta,
            new File([JSON.stringify(updatedHp)], 'config.json'),
            new File([new TextEncoder().encode('v2')], 'style_vectors.npy'),
        );

        expect(updatedMeta.manifest.speakers.map((speaker) => speaker.local_id)).toEqual([0, 2]);
        expect(updatedMeta.manifest.speakers[0].uuid).toBe(originalUuid);
        expect(updatedMeta.manifest.speakers[0].name).toBe('カスタム話者A');
        expect(updatedMeta.manifest.speakers[0].supported_languages).toEqual(['ja', 'en-US', 'zh-CN']);
        expect(updatedMeta.manifest.speakers[0].styles.map((style) => style.local_id)).toEqual([0, 2]);
        expect(updatedMeta.manifest.speakers[1].name).toBe('SpeakerC');
        expect(updatedMeta.style_vectors).toEqual(new TextEncoder().encode('v2'));
        expect(warnings.length).toBeGreaterThanOrEqual(3);
    });

    it('2 回連続の上書きでもテンソルデータを破壊せず、ONNX メタデータキーも重複しない', async () => {
        const hpFile = new File([JSON.stringify(sampleHyperParameters({ extraFields: true }))], 'config.json');
        const metadata = await Aivmlib.generateAivmMetadata(
            'Style-Bert-VITS2 (JP-Extra)',
            hpFile,
            new File([new TextEncoder().encode('v1')], 'style_vectors.npy'),
        );

        const { file: baseFile, tensorBytes } = buildMinimalSafetensorsFile();
        const firstAivm = await Aivmlib.writeAivmMetadata(baseFile, metadata);
        metadata.manifest.name = 'SecondWrite';
        const secondAivm = await Aivmlib.writeAivmMetadata(firstAivm, metadata);

        expect(await extractSafetensorsTensorBody(secondAivm)).toEqual(tensorBytes);
        expect((await Aivmlib.readAivmMetadata(secondAivm)).manifest.name).toBe('SecondWrite');

        const baseOnnx = buildMinimalOnnxFile('base.aivmx', { custom_key: 'custom_value' });
        const firstAivmx = await Aivmlib.writeAivmxMetadata(baseOnnx, metadata);
        metadata.manifest.name = 'ThirdWrite';
        const secondAivmx = await Aivmlib.writeAivmxMetadata(firstAivmx, metadata);

        const decoded = onnx.ModelProto.decode(new Uint8Array(await secondAivmx.arrayBuffer()));
        const keys = (decoded.metadataProps ?? []).map((prop) => prop.key ?? '');
        expect(keys.length).toBe(new Set(keys).size);
        const propsMap = Object.fromEntries((decoded.metadataProps ?? []).map((prop) => [prop.key, prop.value]));
        expect(propsMap.custom_key).toBe('custom_value');
        expect((await Aivmlib.readAivmxMetadata(secondAivmx)).manifest.name).toBe('ThirdWrite');
    });

    it.each([
        [{}, { Neutral: 0 }],
        [{ SpeakerA: 0 }, {}],
        [{ SpeakerA: 0, SpeakerB: 0 }, { Neutral: 0 }],
        [{ SpeakerA: 0 }, { Neutral: 0, Happy: 0 }],
        [{ SpeakerA: -1 }, { Neutral: 0 }],
        [{ SpeakerA: 0 }, { Neutral: -1 }],
        [{ SpeakerA: 0 }, { Neutral: 32 }],
    ])('不正な話者 ID・スタイル ID の境界値を拒否する (%o, %o)', async (spk2id, style2id) => {
        const hp = sampleHyperParameters({ spk2id, style2id });
        await expect(
            Aivmlib.generateAivmMetadata(
                'Style-Bert-VITS2 (JP-Extra)',
                new File([JSON.stringify(hp)], 'config.json'),
                new File([new TextEncoder().encode('v1')], 'style_vectors.npy'),
            ),
        ).rejects.toThrow();
    });

    it('スタイルベクトル未指定・必須メタデータ欠損・不正 JSON・不正バイナリを拒否する', async () => {
        const hpFile = new File([JSON.stringify(sampleHyperParameters())], 'config.json');
        await expect(
            Aivmlib.generateAivmMetadata('Style-Bert-VITS2 (JP-Extra)', hpFile, null),
        ).rejects.toThrow();

        const validMeta = await Aivmlib.generateAivmMetadata(
            'Style-Bert-VITS2 (JP-Extra)',
            hpFile,
            new File([new TextEncoder().encode('v1')], 'style_vectors.npy'),
        );
        const raw = Aivmlib.serializeAivmMetadata(validMeta);

        for (const requiredKey of ['aivm_manifest', 'aivm_hyper_parameters']) {
            const broken = { ...raw };
            delete broken[requiredKey];
            expect(() => Aivmlib.validateAivmMetadata(broken)).toThrow();
        }
        const withoutStyleVectors = { ...raw };
        delete withoutStyleVectors.aivm_style_vectors;
        expect(Aivmlib.validateAivmMetadata(withoutStyleVectors).style_vectors).toBeUndefined();
        expect(() => Aivmlib.validateAivmMetadata({ ...raw, aivm_manifest: '{broken-json' })).toThrow();

        await expect(
            Aivmlib.readAivmMetadata(new File([new TextEncoder().encode('not-a-safetensors-file')], 'bad.aivm')),
        ).rejects.toThrow();
        await expect(
            Aivmlib.readAivmxMetadata(new File([new TextEncoder().encode('not-an-onnx-file')], 'bad.aivmx')),
        ).rejects.toThrow();
    });
});
