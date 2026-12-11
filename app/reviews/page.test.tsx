// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach,beforeEach,expect,it,vi } from "vitest";
import ReviewsPage from "./page";

vi.mock("../auth-context",()=>({useAuth:()=>({member:{broker:"france",brokers:["france"]}})}));
vi.mock("../broker-context",()=>({useBroker:()=>({workingBroker:"france"})}));
vi.mock("../contacts-context",()=>({useContacts:()=>({contacts:[
  {id:"a",firstName:"Éloi",lastName:"Test",email:"qa@example.invalid",phone:"514-555-0100",broker:"maxime"},
  {id:"b",firstName:"Éloi",lastName:"Test",email:"",phone:"",broker:"france"}
]})}));
const actions:string[]=[];
let configured=false;
beforeEach(()=>{
  actions.length=0;
  configured=false;
  HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  HTMLDialogElement.prototype.close=function(){this.open=false;};
  vi.stubGlobal("fetch",vi.fn(async (url,init)=>{
    expect(url).toBe("/api/reviews");
    const {action}=JSON.parse(init.body);
    actions.push(action);
    if(action==="load")return Response.json({history:[],template:configured?{subject:"Test",message:"Test",version:"v",url:"https://g.page/r/a/review"}:null});
    if(action==="last")return Response.json({date:null});
    if(action==="preview")return Response.json({name:"Test",from:"qa@example.invalid",to:"qa@example.invalid",recent:true});
    throw Error("Envoi interdit");
  }));
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it("choisit un homonyme, bloque sans courriel et sans modèle",async()=>{
  render(<ReviewsPage/>);
  await screen.findByText("Configurez votre message pour commencer.");
  const input=screen.getByRole("searchbox");
  fireEvent.change(input,{target:{value:"eloi test"}});
  expect(screen.getAllByText("Éloi Test")).toHaveLength(2);
  fireEvent.click(screen.getByText(/Sans courriel/));
  expect(screen.getByText(/pas d'adresse/)).toBeTruthy();
  expect((screen.getByText("Prévisualiser") as HTMLButtonElement).disabled).toBe(true);
  expect(actions).not.toContain("send");
});
it("recherche par téléphone ou courriel, prévisualise puis annule sans envoi",async()=>{
  configured=true;
  render(<ReviewsPage/>);
  await screen.findByText("Prévisualiser");
  for(const value of ["qa@","514555"]){
    fireEvent.change(screen.getByRole("searchbox"),{target:{value}});
    expect(screen.getAllByText("Éloi Test")).toHaveLength(1);
  }
  fireEvent.click(screen.getByText("Éloi Test"));
  fireEvent.click(screen.getByText("Prévisualiser"));
  fireEvent.click(await screen.findByText("Envoyer la demande"));
  const dialog=screen.getByRole("dialog");
  expect(dialog.querySelectorAll("input:required")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button",{name:"Annuler"}));
  expect(actions).toEqual(["load","last","preview"]);
});
