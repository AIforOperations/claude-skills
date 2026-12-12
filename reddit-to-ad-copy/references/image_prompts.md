# Image prompts

Prompts for a text-to-image model (for example Nano Banana, GPT Image, Flux). The image must stop the scroll and look like a real phone photo, not an ad.

## Tests every prompt must pass

1. Phone photo: it looks like a person took it on a phone. Natural or bad light, slight angle, everyday clutter. No studio light, no posed models, no designed text.
2. Self-recognition: the audience sees their own life in it.
3. Not an ad: no product shot, no logo, no slogan.
4. Detail: many small, real details (worn edges, smudges, handwriting) so it reads as true.

## Image types (mix them)

1. Annotated notes: a diary, sleep log, receipt or printed article with handwritten notes or circles. 3 to 5 per batch. No medical scans, lab results or documents that look like a diagnosis.
2. Heat or pressure map: an object or room with a heat-map overlay (a mattress, a pillow, a desk). 1 to 2.
3. Cost shock: a receipt, bills or a pile of failed products with prices visible. 1 to 2.
4. Narrator object: a lunchbox, a work bag or a desk that matches the narrator's everyday life. No badges, uniforms or credentials of licensed professionals. 1 to 2.
5. The moment: the scene from the hook, for example a phone showing 3:07 AM on a nightstand. 1 to 2.
6. Grid: 2 or 4 panels side by side, for before and after or several failed fixes. 0 to 1.

Match at least half the images to the hook of the ad, so image and first line tell one story.

## Prompt format

One paragraph of 150 to 300 words, square 1:1. Describe: the subject, the setting, the camera angle and distance, the light, the small details, any handwritten text exactly as it should read. Put what to avoid inside the paragraph ("no studio lighting"), not in a separate list.

## Output

```
<n>. <short title> (<image type>)
<prompt paragraph>
Hook match: <which hook line it supports>
```

## Never

1. Real people's faces or names, or real brands' logos.
2. Medical images that suggest a diagnosis the product treats.
3. Before and after body images, which most ad platforms reject.
