import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ExpandableChipList, WorkspaceProfileIdentity, WorkspaceTabStrip } from "../components/WorkspaceProfile";

it("uses the requested heading without making the photo or plain identity a second profile link", () => {
  const markup = renderToStaticMarkup(<WorkspaceProfileIdentity heading="h1" name="Naya Kuro" photoUrl="/face.png"
    badge={<span>Active</span>} detail="0412 · Primary 4" />);
  expect(markup).toContain(">Naya Kuro</h1><span>Active</span>");
  expect(markup).toContain('src="/face.png" alt=""');
  expect(markup).not.toContain("<a ");
});

it("only puts the selected tab in the tab order and associates it with its panel", () => {
  const markup = renderToStaticMarkup(<WorkspaceTabStrip id="student" label="Profile sections" active="fees" onSelect={() => {}}
    tabs={[{ value: "overview", label: "Overview" }, { value: "fees", label: "Fees" }]} />);
  expect(markup).toContain('id="student-overview" aria-controls="student-overview-panel" aria-selected="false" tabindex="-1"');
  expect(markup).toContain('id="student-fees" aria-controls="student-fees-panel" aria-selected="true" tabindex="0"');
});

it("does not add an expansion control when all chips already fit the preview", () => {
  const markup = renderToStaticMarkup(<ExpandableChipList items={[{ id: "math", label: "Maths" }]} previewCount={4} expandLabel="See more" collapseLabel="Show fewer" />);
  expect(markup).toContain(">Maths</li>");
  expect(markup).not.toContain("See more");
});
